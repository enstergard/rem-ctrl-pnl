import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from paramiko.ssh_exception import AuthenticationException

from app import docker_manager
from app.config import AppConfig, Server, render_command


CONTAINER_ID = "0123456789abcdef" * 4
PS_COMMAND = "docker ps -a --no-trunc --format '{{json .}}'"


def result(stdout="", stderr="", exited=0):
    return {"ok": exited == 0, "exited": exited, "stdout": stdout, "stderr": stderr}


def container(**overrides):
    return {
        "ID": CONTAINER_ID,
        "Names": "web",
        "Image": "registry.example/web:latest",
        "State": "running",
        "Status": "Up 2 hours (healthy)",
        "RunningFor": "3 days ago",
        "Ports": "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp",
        **overrides,
    }


class DockerManagerTests(unittest.TestCase):
    def setUp(self):
        self.config = AppConfig([], [], connect_timeout=3)
        self.server = Server(
            "test", "Test server", "test.invalid", "operator", port=2222,
            connect_kwargs={"password": "ssh-password", "passphrase": "key-passphrase"},
        )
        self.run_patch = patch("app.ssh_runner.run_remote_command")
        self.run = self.run_patch.start()
        self.addCleanup(self.run_patch.stop)

    def listing_results(self, listing):
        self.run.side_effect = [
            result("/usr/bin/docker\n"), result("Docker version 27.5.1, build test\n"), listing,
        ]

    def rendered_commands(self):
        return [render_command(call.args[2], call.args[3]) for call in self.run.call_args_list]

    def test_lists_running_and_stopped_containers_as_json_lines(self):
        rows = [container(), container(
            ID="a" * 64, Names="stopped worker", State="exited",
            Status="Exited (0) 1 day ago", Ports="", Image="worker:old",
        )]
        self.listing_results(result("\n" + "\n\n".join(map(json.dumps, rows)) + "\n"))

        response = docker_manager.list_docker_containers(self.config, self.server)

        self.assertTrue(response["docker_available"])
        self.assertTrue(response["daemon_available"])
        self.assertEqual(response["detail"], "")
        self.assertEqual(response["version"], "Docker version 27.5.1, build test")
        self.assertEqual(response["containers"], [
            {name: row[field] for name, field in {
                "id": "ID", "name": "Names", "image": "Image", "state": "State",
                "status": "Status", "created_ago": "RunningFor", "ports": "Ports",
            }.items()} for row in rows
        ])
        self.assertEqual(self.rendered_commands(), ["command -v docker", "docker --version", PS_COMMAND])
        self.assertIn("{{{{json .}}}}", self.run.call_args.args[2].command)
        for call in self.run.call_args_list:
            self.assertIs(call.args[0], self.config)
            self.assertIs(call.args[1], self.server)
            self.assertFalse(call.args[2].pty)
            self.assertNotIn("sudo", render_command(call.args[2], call.args[3]))

    def test_empty_listing_is_available(self):
        self.listing_results(result("\n\n"))
        response = docker_manager.list_docker_containers(self.config, self.server)
        self.assertTrue(response["daemon_available"])
        self.assertEqual(response["containers"], [])

    def test_missing_cli_is_distinct_from_unavailable_daemon(self):
        self.run.return_value = result(exited=1)
        response = docker_manager.list_docker_containers(self.config, self.server)
        self.assertEqual(response, {
            "docker_available": False, "daemon_available": False, "containers": [],
            "detail": "Docker не установлен или не найден в PATH.",
        })
        self.assertEqual(self.rendered_commands(), ["command -v docker"])

    def test_daemon_denied_or_down_preserves_diagnostics(self):
        for message, detail in (
            ("permission denied while connecting to /var/run/docker.sock", "Нет прав на доступ к Docker."),
            ("Cannot connect to the Docker daemon. Is the docker daemon running?", "Служба Docker недоступна."),
        ):
            with self.subTest(message=message):
                self.listing_results(result(stdout="client diagnostic", stderr=message, exited=1))
                response = docker_manager.list_docker_containers(self.config, self.server)
                self.assertTrue(response["docker_available"])
                self.assertFalse(response["daemon_available"])
                self.assertEqual(response["containers"], [])
                self.assertIn(detail, response["detail"])
                self.assertIn("stdout: client diagnostic", response["detail"])
                self.assertIn("stderr: " + message, response["detail"])

    def test_version_is_optional(self):
        for version_result in (result(stderr="version unavailable", exited=1), result("\n")):
            with self.subTest(version_result=version_result):
                self.run.side_effect = [result("/bin/docker"), version_result, result()]
                response = docker_manager.list_docker_containers(self.config, self.server)
                self.assertNotIn("version", response)
                self.assertTrue(response["daemon_available"])

    def test_invalid_json_or_fields_do_not_return_partial_listing(self):
        for invalid in ("not JSON", "[]", "null", "{}", json.dumps(container(State=None))):
            with self.subTest(invalid=invalid):
                self.listing_results(result(json.dumps(container()) + "\n" + invalid))
                with self.assertRaisesRegex(RuntimeError, "Invalid Docker container .*line 2"):
                    docker_manager.list_docker_containers(self.config, self.server)

    def test_ssh_errors_are_readable_and_redacted_at_each_probe(self):
        for successful_probes in range(3):
            with self.subTest(successful_probes=successful_probes):
                self.run.side_effect = [result("docker")] * successful_probes + [
                    AuthenticationException("authentication failed: ssh-password key-passphrase"),
                ]
                with self.assertRaises(RuntimeError) as caught:
                    docker_manager.list_docker_containers(self.config, self.server)
                self.assertIn("failed over SSH", str(caught.exception))
                self.assertIn("authentication failed", str(caught.exception))
                self.assertNotIn("ssh-password", str(caught.exception))
                self.assertNotIn("key-passphrase", str(caught.exception))

    def test_diagnostics_redact_credentials(self):
        self.listing_results(result("ssh-password", "key-passphrase", exited=1))
        response = docker_manager.list_docker_containers(self.config, self.server)
        self.assertNotIn("ssh-password", response["detail"])
        self.assertNotIn("key-passphrase", response["detail"])
        self.assertIn("[redacted]", response["detail"])

    def test_only_start_stop_and_restart_are_executed(self):
        for action in ("start", "stop", "restart"):
            for container_id in ("a" * 12, CONTAINER_ID.upper()):
                with self.subTest(action=action, container_id=container_id):
                    self.run.return_value = result(container_id + "\n")
                    response = docker_manager.docker_container_action(
                        self.config, self.server, container_id, action,
                    )
                    self.assertEqual(response, {
                        "ok": True, "container_id": container_id, "action": action,
                        "exited": 0, "stdout": container_id + "\n", "stderr": "",
                    })
                    self.assertEqual(self.rendered_commands()[-1], f"docker {action} {container_id}")

    def test_invalid_actions_do_not_open_ssh(self):
        for action in ("exec", "rm", "STOP", "START", "start; id", "stop; id", "restart\nwhoami", "", None, []):
            with self.subTest(action=action), self.assertRaises(ValueError):
                docker_manager.docker_container_action(self.config, self.server, CONTAINER_ID, action)
        self.run.assert_not_called()

    def test_invalid_ids_do_not_open_ssh_for_actions_or_logs(self):
        invalid_ids = (
            "a" * 11, "a" * 65, "g" * 12, "web", "", None, [],
            CONTAINER_ID + "; id", "$(whoami)", "--help", " " + CONTAINER_ID,
            CONTAINER_ID + "\n", CONTAINER_ID + "\x00",
        )
        with patch("app.ssh_runner.stream_remote_command") as stream:
            for container_id in invalid_ids:
                with self.subTest(container_id=container_id):
                    with self.assertRaises(ValueError):
                        docker_manager.docker_container_action(self.config, self.server, container_id, "stop")
                    with self.assertRaises(ValueError):
                        list(docker_manager.stream_docker_logs(self.config, self.server, container_id))
            stream.assert_not_called()
        self.run.assert_not_called()

    def test_nonzero_action_raises_with_stdout_and_stderr_without_credentials(self):
        self.run.return_value = result("partial output ssh-password", "denied key-passphrase", exited=125)
        with self.assertRaises(RuntimeError) as caught:
            docker_manager.docker_container_action(self.config, self.server, CONTAINER_ID, "stop")
        message = str(caught.exception)
        self.assertIn("Docker stop failed (exit 125)", message)
        self.assertIn("stdout: partial output", message)
        self.assertIn("stderr: denied", message)
        self.assertNotIn("ssh-password", message)
        self.assertNotIn("key-passphrase", message)

    def test_action_ssh_error_is_readable(self):
        self.run.side_effect = OSError("connection refused")
        with self.assertRaisesRegex(RuntimeError, "SSH: connection refused"):
            docker_manager.docker_container_action(self.config, self.server, CONTAINER_ID, "restart")

    def test_logs_delegate_lazily_with_exact_rendered_command(self):
        consumed = []

        def chunks():
            for chunk in ("timestamp stdout\n", "timestamp stderr\n"):
                consumed.append(chunk)
                yield chunk

        with patch("app.ssh_runner.stream_remote_command", return_value=chunks()) as stream:
            logs = docker_manager.stream_docker_logs(self.config, self.server, CONTAINER_ID)
            self.assertEqual(consumed, [])
            self.assertEqual(next(logs), "timestamp stdout\n")
            self.assertEqual(len(consumed), 1)
            self.assertEqual(list(logs), ["timestamp stderr\n"])
            config, server, command, params = stream.call_args.args
            self.assertIs(config, self.config)
            self.assertIs(server, self.server)
            self.assertTrue(command.stream)
            self.assertFalse(command.pty)
            self.assertEqual(render_command(command, params),
                             f"docker logs --tail 100 --follow --timestamps {CONTAINER_ID}")
        self.run.assert_not_called()

    def test_closing_logs_closes_remote_generator(self):
        closed = []

        def chunks():
            try:
                yield "first"
                yield "second"
            finally:
                closed.append(True)

        with patch("app.ssh_runner.stream_remote_command", return_value=chunks()):
            logs = docker_manager.stream_docker_logs(self.config, self.server, CONTAINER_ID)
            self.assertEqual(next(logs), "first")
            logs.close()
        self.assertEqual(closed, [True])

    def test_streamed_errors_are_redacted(self):
        def chunks():
            yield "[error] authentication failed ssh-password\n"
            raise OSError("connection lost key-passphrase")

        with patch("app.ssh_runner.stream_remote_command", return_value=chunks()):
            logs = docker_manager.stream_docker_logs(self.config, self.server, CONTAINER_ID)
            self.assertEqual(next(logs), "[error] authentication failed [redacted]\n")
            with self.assertRaisesRegex(RuntimeError, "SSH: connection lost \\[redacted\\]"):
                next(logs)

    def test_stream_setup_error_is_readable_and_redacted(self):
        with patch("app.ssh_runner.stream_remote_command", side_effect=OSError("failed ssh-password")):
            with self.assertRaisesRegex(RuntimeError, "SSH: failed \\[redacted\\]"):
                list(docker_manager.stream_docker_logs(self.config, self.server, CONTAINER_ID))

    def test_logs_use_fabric_channel_without_forwarding_or_file_transfer(self):
        connection = Mock()
        channel = connection.client.get_transport.return_value.open_session.return_value
        channel.recv_ready.return_value = False
        channel.recv_stderr_ready.return_value = False
        channel.exit_status_ready.return_value = True
        channel.recv_exit_status.return_value = 0
        with patch("app.ssh_runner.Connection", return_value=connection) as fabric:
            chunks = list(docker_manager.stream_docker_logs(self.config, self.server, CONTAINER_ID))
        rendered = f"docker logs --tail 100 --follow --timestamps {CONTAINER_ID}"
        channel.exec_command.assert_called_once_with(rendered)
        self.assertEqual(chunks, [f"$ {rendered}\n\n", "\n\n[exit 0]\n"])
        self.assertIs(fabric.call_args.kwargs["connect_kwargs"], self.server.connect_kwargs)
        self.assertFalse(fabric.call_args.kwargs.get("forward_agent", False))
        channel.request_forward_agent.assert_not_called()
        channel.get_pty.assert_not_called()
        connection.sftp.assert_not_called()
        channel.close.assert_called_once_with()
        connection.close.assert_called_once_with()

    def test_fabric_uses_existing_local_auth_and_no_agent_forwarding(self):
        self.run_patch.stop()
        connect_kwargs = {
            "key_filename": "/local/identity", "look_for_keys": False, "allow_agent": False,
        }
        server = Server("key", "Key auth", "key.invalid", "operator", 2223, connect_kwargs)
        connection = Mock()
        connection.run.return_value = SimpleNamespace(ok=True, exited=0, stdout="done\n", stderr="")
        with patch("app.ssh_runner.Connection", return_value=connection) as fabric:
            docker_manager.docker_container_action(self.config, server, CONTAINER_ID, "restart")
        self.assertEqual(fabric.call_args.kwargs, {
            "host": server.host, "user": server.user, "port": 2223,
            "forward_agent": False,
            "connect_timeout": 3, "connect_kwargs": connect_kwargs,
        })
        self.assertFalse(fabric.call_args.kwargs.get("forward_agent", False))
        connection.run.assert_called_once_with(f"docker restart {CONTAINER_ID}", hide=True, warn=True, pty=False)
        connection.sftp.assert_not_called()
        connection.close.assert_called_once_with()

    def test_system_commands_use_fixed_allowlist(self):
        commands = {
            "networks": "docker network ls",
            "images": "docker image ls",
            "volumes": "docker volume ls",
            "disk_usage": "docker system df",
            "prune": "docker system prune -af",
            "prune_volumes": "docker system prune --volumes -f",
        }
        for action, command in commands.items():
            with self.subTest(action=action):
                self.run.return_value = result("command output\n")
                response = docker_manager.docker_system_command(self.config, self.server, action, confirmed=True)
                self.assertEqual(self.rendered_commands()[-1], command)
                self.assertEqual(response["command"], command)
                self.assertEqual(response["stdout"], "command output\n")
                self.assertTrue(response["ok"])

    def test_volume_prune_requires_confirmation_before_ssh(self):
        with self.assertRaisesRegex(ValueError, "Подтвердите"):
            docker_manager.docker_system_command(self.config, self.server, "prune_volumes")
        self.run.assert_not_called()

    def test_system_commands_reject_arbitrary_shell(self):
        for action in ("docker system prune -af", "prune; id", "rm", "", None, []):
            with self.subTest(action=action), self.assertRaises(ValueError):
                docker_manager.docker_system_command(self.config, self.server, action, confirmed=True)
        self.run.assert_not_called()

    def test_system_command_failure_preserves_redacted_diagnostics(self):
        self.run.return_value = result("partial output", "denied ssh-password", exited=1)
        with self.assertRaises(RuntimeError) as caught:
            docker_manager.docker_system_command(self.config, self.server, "prune", confirmed=True)
        self.assertIn("partial output", str(caught.exception))
        self.assertIn("denied", str(caught.exception))
        self.assertNotIn("ssh-password", str(caught.exception))

    def test_repeated_listing_reads_current_status_again(self):
        self.run.side_effect = [
            result("docker"), result("version"), result(json.dumps(container(State="running"))),
            result("docker"), result("version"), result(json.dumps(container(State="exited", Status="Exited (0)"))),
        ]
        first = docker_manager.list_docker_containers(self.config, self.server)
        second = docker_manager.list_docker_containers(self.config, self.server)
        self.assertEqual(first["containers"][0]["state"], "running")
        self.assertEqual(second["containers"][0]["state"], "exited")
        self.assertEqual(self.rendered_commands().count(PS_COMMAND), 2)

    def shell_result(self, stdout="", stderr="", exited=0):
        return SimpleNamespace(ok=exited == 0, stdout=stdout, stderr=stderr, exited=exited)

    def test_container_shell_prefers_sh_and_uses_docker_exec(self):
        connection = Mock()
        connection.run.side_effect = [self.shell_result(json.dumps({"Running": True})), self.shell_result()]
        command = docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID)
        self.assertEqual(command, f"docker exec -it -e TERM=xterm-256color {CONTAINER_ID} /bin/sh")
        self.assertEqual(connection.run.call_args_list[0].args[0],
                         f"docker inspect --type container --format '{{{{json .State}}}}' {CONTAINER_ID}")
        self.assertEqual(connection.run.call_args_list[1].args[0], f"docker exec {CONTAINER_ID} /bin/sh -c 'exit 0'")

    def test_container_shell_falls_back_to_bash_then_ash(self):
        for failures, shell in ((1, "/bin/bash"), (2, "/bin/ash"), (3, "sh"), (4, "bash"), (5, "ash")):
            with self.subTest(shell=shell):
                connection = Mock()
                connection.run.side_effect = [self.shell_result(json.dumps({"Running": True}))] + [
                    self.shell_result(stderr="not found", exited=127),
                ] * failures + [self.shell_result()]
                command = docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID)
                self.assertTrue(command.endswith(" " + shell), command)

    def test_container_without_shell_reports_clear_error(self):
        connection = Mock()
        connection.run.side_effect = [self.shell_result(json.dumps({"Running": True}))] + [
            self.shell_result(stderr="executable file not found", exited=127),
        ] * 6
        with self.assertRaisesRegex(RuntimeError, "нет доступной оболочки"):
            docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID)
        self.assertEqual(connection.run.call_count, 7)

    def test_container_shell_checks_state_before_exec(self):
        for state in ({"Running": False}, {"Running": True, "Paused": True}, {"Running": True, "Restarting": True}):
            with self.subTest(state=state):
                connection = Mock()
                connection.run.return_value = self.shell_result(json.dumps(state))
                with self.assertRaises(ValueError):
                    docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID)
                self.assertEqual(connection.run.call_count, 1)

    def test_container_shell_rejects_invalid_id_without_ssh(self):
        connection = Mock()
        with self.assertRaises(ValueError):
            docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID + ";id")
        connection.run.assert_not_called()

    def test_container_shell_does_not_hide_docker_permission_errors(self):
        connection = Mock()
        connection.run.side_effect = [self.shell_result(json.dumps({"Running": True})),
                                      self.shell_result(stderr="permission denied", exited=1)]
        with self.assertRaisesRegex(RuntimeError, "permission denied"):
            docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID)
        self.assertEqual(connection.run.call_count, 2)

    def test_container_shell_inspect_errors_and_invalid_json(self):
        for response in (self.shell_result(stderr="not found", exited=1), self.shell_result("not JSON"), self.shell_result("[]")):
            with self.subTest(response=response):
                connection = Mock()
                connection.run.return_value = response
                with self.assertRaises(RuntimeError):
                    docker_manager.prepare_docker_shell(connection, self.server, CONTAINER_ID)
                self.assertEqual(connection.run.call_count, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
