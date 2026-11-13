import os
import time
import unittest

from app.config import AppConfig, Server
from app.ssh_runner import _open_connection
from app.ssh_auth import CONFIG, check_ssh_auth, set_ssh_password_auth


@unittest.skipUnless(os.environ.get("REM_CTRL_SSH_AUTH_TEST_HOST"), "Requires disposable sshd fixture, never use a production server")
class SshAuthIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.config = AppConfig([], [])
        self.host = os.environ["REM_CTRL_SSH_AUTH_TEST_HOST"]
        self.password = "auth-fixture-password"
        self.server = Server("fixture", "fixture", self.host, "root", 2222, {
            "key_filename": os.environ["REM_CTRL_SSH_AUTH_TEST_KEY"],
            "look_for_keys": False, "allow_agent": False,
        })
        self.connection = _open_connection(self.config, self.server)
        self.addCleanup(self.connection.close)
        self.sftp = self.connection.sftp()
        with self.sftp.open(CONFIG, "rb") as handle:
            self.original = handle.read()
        self.mode = self.sftp.stat(CONFIG).st_mode
        self.config_files = set(self.sftp.listdir("/etc/ssh"))
        self.addCleanup(self.restore)

    def restore(self):
        with self.sftp.open(CONFIG, "wb") as handle:
            handle.write(self.original)
        self.connection.run("systemctl reload sshd.service", hide=True)
        time.sleep(0.2)

    def password_server(self):
        return Server("password", "password", self.host, "root", 2222, {
            "password": self.password, "allow_agent": False, "look_for_keys": False,
        })

    def test_toggle_enforces_real_authentication_and_preserves_metadata(self):
        before = check_ssh_auth(self.config, self.server)
        self.assertTrue(before["password_enabled"])
        result = set_ssh_password_auth(self.config, self.server, False)
        self.assertFalse(result["password_authentication"])
        self.assertFalse(result["keyboard_interactive"])
        self.assertNotIn("Резервная копия:", result["output"])
        created = set(self.sftp.listdir("/etc/ssh")) - self.config_files
        self.assertFalse(any(".rem-ctrl-backup-" in name or ".rem-ctrl-tmp-" in name for name in created))
        self.assertEqual(self.sftp.stat(CONFIG).st_mode, self.mode)
        with self.assertRaises(Exception):
            rejected = _open_connection(self.config, self.password_server())
            rejected.close()
        result = set_ssh_password_auth(self.config, self.server, True)
        self.assertTrue(result["password_authentication"])
        time.sleep(0.2)
        allowed = _open_connection(self.config, self.password_server())
        allowed.close()
        with self.sftp.open("/etc/ssh/sshd_config.d/50-test.conf") as handle:
            self.assertIn(b"PasswordAuthentication yes", handle.read())

    def test_match_override_is_detected_and_restored(self):
        original = self.original + b"\nMatch User root\n PasswordAuthentication yes\n KbdInteractiveAuthentication no\n"
        with self.sftp.open(CONFIG, "wb") as handle:
            handle.write(original)
        self.connection.run("/usr/sbin/sshd -t && systemctl reload sshd.service", hide=True)
        time.sleep(0.2)
        with self.assertRaisesRegex(RuntimeError, "Match/Include"):
            set_ssh_password_auth(self.config, self.server, False)
        with self.sftp.open(CONFIG, "rb") as handle:
            self.assertEqual(handle.read(), original)

    def test_password_only_connection_cannot_disable_without_working_key(self):
        with self.assertRaisesRegex(RuntimeError, "Не удалось подтвердить новое подключение по ключу"):
            set_ssh_password_auth(self.config, self.password_server(), False)
        with self.sftp.open(CONFIG, "rb") as handle:
            self.assertEqual(handle.read(), self.original)


if __name__ == "__main__":
    unittest.main()
