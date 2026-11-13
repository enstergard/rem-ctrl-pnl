from io import BytesIO
import unittest
from unittest.mock import MagicMock, patch

from paramiko.ssh_exception import AuthenticationException, NoValidConnectionsError, SSHException

from app.config import AppConfig, Server
from app import ssh_auth as auth
from app import ssh_runner


class SshAuthTests(unittest.TestCase):
    def setUp(self):
        self.config = AppConfig([], [])
        self.server = Server("test", "test", "fixture.invalid", "root", connect_kwargs={"password": "test-secret"})
        self.connection = MagicMock()
        self.connection.sftp.return_value.normalize.return_value = auth.CONFIG
        self.connection.sftp.return_value.open.return_value.__enter__.return_value.read.return_value = b"Include /etc/ssh/sshd_config.d/*.conf\n# original\n"

    def status(self, enabled=True, **extra):
        return {"password_enabled": enabled, "password_authentication": enabled,
                "pubkey_authentication": True, "management_blocked": "", **extra}

    def transaction(self, enabled=False, status=None, run=None, verify=None):
        with patch.object(auth, "_open_connection", return_value=self.connection), \
             patch.object(auth, "_status", side_effect=status or [(self.status(), "sshd"), (self.status(False), "sshd")]), \
             patch.object(auth, "_reload_service", return_value="systemctl reload sshd.service"), \
             patch.object(auth, "_run", side_effect=run or (lambda *args: "")) as runner, \
             patch.object(auth, "_verify_key", side_effect=verify) as key:
            return auth.set_ssh_password_auth(self.config, self.server, enabled), runner, key

    def test_managed_block_precedes_include_and_does_not_accumulate(self):
        original = b"Include /etc/ssh/sshd_config.d/*.conf\nPasswordAuthentication yes\nMatch User special\n PasswordAuthentication yes\n"
        disabled = auth._managed_config(original, False)
        self.assertLess(disabled.index(b"PasswordAuthentication no"), disabled.index(b"Include"))
        self.assertIn(b"KbdInteractiveAuthentication no", disabled)
        self.assertIn(b"ChallengeResponseAuthentication no", disabled)
        enabled = auth._managed_config(disabled, True)
        self.assertEqual(enabled.count(auth.BEGIN.encode()), 1)
        self.assertTrue(enabled.endswith(original))

    def test_malformed_block_is_not_overwritten(self):
        for text in (auth.BEGIN, auth.END, auth.BEGIN + "\n" + auth.BEGIN + "\n" + auth.END):
            with self.subTest(text=text), self.assertRaises(ValueError):
                auth._managed_config(text.encode(), False)

    def test_disabling_verifies_key_without_creating_backup(self):
        result, runner, key = self.transaction()
        self.assertEqual(key.call_count, 2)
        self.assertEqual(key.call_args_list[0].kwargs, {})
        self.assertEqual(key.call_args_list[1].kwargs, {"after_reload": True})
        commands = [item.args[1] for item in runner.call_args_list]
        self.assertIn("sshd -t", commands)
        self.assertIn("systemctl reload sshd.service", commands)
        self.assertNotIn("резервн", result["output"].lower())
        self.assertFalse(any("rem-ctrl-backup-" in command for command in commands))
        self.assertEqual(sum(command.startswith("cp ") for command in commands), 1)
        self.assertIn("--preserve=all", commands[0])
        self.connection.close.assert_called_once()

    def test_key_failure_happens_before_any_config_write(self):
        with self.assertRaisesRegex(RuntimeError, "no key"):
            self.transaction(verify=RuntimeError("no key"))
        self.connection.sftp.return_value.open.assert_not_called()

    def test_disabled_pubkey_or_mfa_refuses_change(self):
        for extra in ({"pubkey_authentication": False}, {"management_blocked": "MFA"}):
            with self.subTest(extra=extra), self.assertRaises(RuntimeError):
                self.transaction(status=[(self.status(**extra), "sshd")])
        self.connection.sftp.return_value.open.assert_not_called()

    def test_unchanged_status_does_not_write_or_reload(self):
        result, runner, key = self.transaction(status=[(self.status(False), "sshd")])
        runner.assert_not_called()
        key.assert_not_called()
        self.assertIn("не требуются", result["output"])

    def test_validation_failure_restores_original_from_memory(self):
        commands = []
        def run(connection, command):
            commands.append(command)
            if command == "sshd -t":
                raise RuntimeError("invalid config")
            return ""
        with self.assertRaisesRegex(RuntimeError, "Исходный конфиг восстановлен"):
            self.transaction(run=run)
        self.assertFalse(any("rem-ctrl-backup-" in command for command in commands))
        self.assertEqual(sum(command.startswith("mv -fT") for command in commands), 2)
        handle = self.connection.sftp.return_value.open.return_value.__enter__.return_value
        self.assertEqual(handle.write.call_args_list[-1].args[0], b"Include /etc/ssh/sshd_config.d/*.conf\n# original\n")
        self.assertEqual(commands[-1], "systemctl reload sshd.service")

    def test_match_override_refuses_change_and_rolls_back(self):
        with self.assertRaisesRegex(RuntimeError, "Match/Include"):
            self.transaction(status=[(self.status(), "sshd"), (self.status(), "sshd")])

    def test_rollback_failure_is_explicit_and_redacts_password(self):
        copies = 0
        def run(connection, command):
            nonlocal copies
            if command.startswith("cp "):
                copies += 1
            if command == "sshd -t" or copies > 1:
                raise RuntimeError("broken test-secret")
            return ""
        with self.assertRaisesRegex(RuntimeError, "ОШИБКА ОТКАТА") as error:
            self.transaction(run=run)
        self.assertNotIn("test-secret", str(error.exception))
        self.assertIn("[redacted]", str(error.exception))

    def test_real_publickey_method_is_required(self):
        self.connection.client.get_transport.return_value.auth_handler.auth_method = "password"
        with patch.object(auth, "_open_connection", return_value=self.connection) as opening:
            with self.assertRaisesRegex(RuntimeError, "не использовало publickey"):
                auth._verify_key(self.config, self.server)
        kwargs = opening.call_args.args[1].connect_kwargs
        self.assertIsNone(kwargs["password"])
        self.assertTrue(kwargs["look_for_keys"])
        self.connection.close.assert_called_once()

    def refused(self):
        return NoValidConnectionsError({("10.0.0.24", 22): ConnectionRefusedError(111, "Connection refused")})

    def test_post_reload_retries_port_refusal_then_accepts_working_key(self):
        self.connection.client.get_transport.return_value.auth_handler.auth_method = "publickey"
        with patch.object(auth, "_open_connection", side_effect=[self.refused(), self.refused(), self.connection]) as opening, \
             patch.object(auth, "_run", return_value=""), patch.object(auth.time, "sleep") as sleep:
            auth._verify_key(self.config, self.server, after_reload=True)
        self.assertEqual(opening.call_count, 3)
        self.assertEqual([item.args[0] for item in sleep.call_args_list], [0.5, 1])
        for call in opening.call_args_list:
            self.assertLessEqual(call.args[0].connect_timeout, 3)
            self.assertIsNone(call.args[1].connect_kwargs["password"])
        self.connection.close.assert_called_once()

    def test_post_reload_does_not_retry_authentication_or_host_key_errors(self):
        for error in (AuthenticationException("Authentication failed"), SSHException("Host key mismatch")):
            with self.subTest(error=error), patch.object(auth, "_open_connection", side_effect=error) as opening, \
                 patch.object(auth.time, "sleep") as sleep:
                with self.assertRaises(RuntimeError):
                    auth._verify_key(self.config, self.server, after_reload=True)
                self.assertEqual(opening.call_count, 1)
                sleep.assert_not_called()

    def test_persistent_network_error_is_bounded_and_not_reported_as_bad_key(self):
        with patch.object(auth, "_open_connection", side_effect=self.refused()) as opening, \
             patch.object(auth.time, "sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError, "ошибка соединения, а не отказ ключа"):
                auth._verify_key(self.config, self.server, after_reload=True)
        self.assertEqual(opening.call_count, 6)
        self.assertEqual(sleep.call_count, 5)

    def test_post_reload_retry_window_has_a_deadline(self):
        with patch.object(auth, "_open_connection", side_effect=self.refused()) as opening, \
             patch.object(auth.time, "monotonic", side_effect=[0, 0, 16]), patch.object(auth.time, "sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError, "повторные попытки исчерпаны"):
                auth._verify_key(self.config, self.server, after_reload=True)
        self.assertEqual(opening.call_count, 1)
        sleep.assert_not_called()

    def test_prechange_connection_failure_is_not_retried_or_misdiagnosed(self):
        with patch.object(auth, "_open_connection", side_effect=self.refused()) as opening, \
             patch.object(auth.time, "sleep") as sleep:
            with self.assertRaisesRegex(RuntimeError, "проверка входа по ключу не завершена"):
                auth._verify_key(self.config, self.server)
        self.assertEqual(opening.call_count, 1)
        sleep.assert_not_called()

    def test_post_reload_failure_still_rolls_back(self):
        with self.assertRaisesRegex(RuntimeError, "Исходный конфиг восстановлен"):
            self.transaction(verify=[None, RuntimeError("post-reload failure")])

    def test_connection_failed_to_open_is_closed(self):
        with patch.object(ssh_runner, "Connection", return_value=self.connection):
            self.connection.open.side_effect = self.refused()
            with self.assertRaises(NoValidConnectionsError):
                ssh_runner._open_connection(self.config, self.server)
        self.connection.close.assert_called_once()

    def test_parser_requires_key_status_fields(self):
        with self.assertRaises(RuntimeError):
            auth._options("passwordauthentication no")

    def conditional_files(self, files):
        sftp = MagicMock()
        def opened(path, mode):
            if path not in files:
                raise FileNotFoundError(path)
            return BytesIO(files[path].encode())
        sftp.open.side_effect = opened
        sftp.listdir.side_effect = lambda path: [name[len(path.rstrip('/')) + 1:] for name in files
            if name.startswith(path.rstrip('/') + '/') and '/' not in name[len(path.rstrip('/')) + 1:]]
        return auth._conditional_auth(sftp)

    def test_conditional_auth_detects_nested_globs_and_relative_includes(self):
        files = {
            auth.CONFIG: "Include sshd_config.d/*.conf\nPasswordAuthentication no\n",
            "/etc/ssh/sshd_config.d/a.conf": "Include deeper/*.conf\n",
            "/etc/ssh/deeper/b.conf": "Match User other\n PasswordAuthentication yes\n",
        }
        self.assertEqual(self.conditional_files(files), ["/etc/ssh/deeper/b.conf:2", auth.CONFIG + ":2"])

    def test_conditional_auth_ignores_comments_and_unrelated_match_settings(self):
        self.assertEqual(self.conditional_files({auth.CONFIG: "# Match User root\n# PasswordAuthentication yes\nMatch Group sftp\n ChrootDirectory /home\n"}), [])

    def test_conditional_auth_detects_keyboard_and_authentication_methods(self):
        for name in ("KbdInteractiveAuthentication", "ChallengeResponseAuthentication", "AuthenticationMethods"):
            with self.subTest(name=name):
                found = self.conditional_files({auth.CONFIG: f"Match all\n {name}=no\n"})
                self.assertEqual(found, [auth.CONFIG + ":2"])

    def test_auth_match_in_include_remains_conditional_in_parent(self):
        found = self.conditional_files({auth.CONFIG: "Include child.conf\nPasswordAuthentication yes\n", "/etc/ssh/child.conf": "Match User special\n"})
        self.assertEqual(found, [auth.CONFIG + ":2"])


if __name__ == "__main__":
    unittest.main()
