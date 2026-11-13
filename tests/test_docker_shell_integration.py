import asyncio
import json
import os
import re
import unittest
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed


def terminal_text(output):
    output = re.sub(r"\x1b\][^\x07]*\x07", "", output)
    return re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", output).replace("\r", "")


@unittest.skipUnless(os.environ.get("REM_CTRL_SHELL_TEST_HOST"), "Requires disposable SSH/Docker shell fixtures")
class DockerShellIntegrationTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.target = {
            "host": os.environ["REM_CTRL_SHELL_TEST_HOST"], "user": "root", "port": 2222,
            "password": "lab-shell-password",
        }
        base = os.environ.get("REM_CTRL_SHELL_TEST_API", "http://127.0.0.1:8000")
        cls.ws_base = base.replace("http", "ws", 1) + "/ws/ssh-terminal?"
        request = Request(
            base + "/api/docker/list", data=json.dumps({"one_time_server": cls.target}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=30) as response:
            data = json.load(response)
        if not data.get("daemon_available"):
            raise RuntimeError(data)
        cls.containers = {item["name"]: item["id"] for item in data["containers"]}

    def url(self, kind=None, command="docker_shell"):
        query = {**self.target, "command": command}
        if kind:
            query["container_id"] = self.containers["rem-ctrl-shell-test-" + kind]
        return self.ws_base + urlencode(query)

    async def receive_until(self, socket, marker):
        output = ""
        try:
            async with asyncio.timeout(15):
                while marker not in terminal_text(output):
                    output += await socket.recv()
        except TimeoutError:
            self.fail(f"Terminal did not produce {marker!r}: {output!r}")
        return output

    async def receive_closed(self, socket):
        output = ""
        async with asyncio.timeout(15):
            try:
                while True:
                    output += await socket.recv()
            except ConnectionClosed:
                return output

    async def interactive(self, kind, shell):
        async with connect(self.url(kind)) as socket:
            output = await self.receive_until(socket, "TERM=xterm-256color")
            self.assertIn(shell, output)
            await socket.send(json.dumps({"type": "resize", "cols": 90, "rows": 24}))
            await socket.send(json.dumps({"type": "input", "data": "printf '%s\\n' REM_CTRL_\"SHELL_OK\"\r"}))
            output += await self.receive_until(socket, "\nREM_CTRL_SHELL_OK\n")
            await socket.send(json.dumps({"type": "input", "data": "exit\r"}))
            output += await self.receive_closed(socket)
            self.assertIn("[exit 0]", output)
            self.assertEqual(socket.close_code, 1000)

    async def test_sh_input_resize_and_exit(self):
        await self.interactive("sh", "/bin/sh")

    async def test_bash_fallback(self):
        await self.interactive("bash", "/bin/bash")

    async def test_shell_less_container(self):
        async with connect(self.url("none")) as socket:
            output = await self.receive_closed(socket)
            self.assertIn("нет доступной оболочки", output)
            self.assertNotIn("$ docker exec -it", output)

    async def test_stopped_container(self):
        async with connect(self.url("stopped")) as socket:
            output = await self.receive_closed(socket)
            self.assertIn("Контейнер не запущен", output)
            self.assertNotIn("$ docker exec -it", output)

    async def test_invalid_id_rejected_before_ssh(self):
        query = {"host": "must-not-connect.invalid", "user": "root", "command": "docker_shell", "container_id": "bad;id"}
        async with connect(self.ws_base + urlencode(query)) as socket:
            output = await self.receive_closed(socket)
            self.assertIn("Некорректный идентификатор", output)
            self.assertEqual(socket.close_code, 1008)

    async def test_host_shell_still_interactive(self):
        async with connect(self.url(command="shell")) as socket:
            await socket.send(json.dumps({"type": "input", "data": "printf '%s\\n' REM_CTRL_\"HOST_OK\"\r"}))
            output = await self.receive_until(socket, "\nREM_CTRL_HOST_OK\n")
            await socket.send(json.dumps({"type": "input", "data": "exit\r"}))
            output += await self.receive_closed(socket)
            self.assertIn("[exit 0]", output)


if __name__ == "__main__":
    unittest.main()
