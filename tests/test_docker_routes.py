import asyncio
import json
import unittest
from unittest.mock import patch

from app.main import app


async def request(path, payload):
    messages = []
    body = json.dumps(payload).encode()
    received = False

    async def receive():
        nonlocal received
        if not received:
            received = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        messages.append(message)

    await app({
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
        "method": "POST", "scheme": "http", "path": path, "raw_path": path.encode(),
        "root_path": "", "query_string": b"", "headers": [(b"content-type", b"application/json")],
        "client": ("127.0.0.1", 1234), "server": ("test", 80),
    }, receive, send)
    status = next(item for item in messages if item["type"] == "http.response.start")
    response = b"".join(item.get("body", b"") for item in messages if item["type"] == "http.response.body")
    return status["status"], dict(status["headers"]), json.loads(response)


class DockerRouteTests(unittest.TestCase):
    def setUp(self):
        self.target = {"one_time_server": {"host": "fixture.invalid", "user": "root"}}

    def test_list_endpoint_is_uncached_and_calls_backend_each_time(self):
        with patch("app.main.list_docker_containers", side_effect=[{"containers": [{"state": "running"}]}, {"containers": [{"state": "exited"}]}]) as listing:
            first = asyncio.run(request("/api/docker/list", self.target))
            second = asyncio.run(request("/api/docker/list", self.target))
        self.assertEqual(first[0], 200)
        self.assertEqual(first[1][b"cache-control"], b"no-store")
        self.assertEqual(first[2]["containers"][0]["state"], "running")
        self.assertEqual(second[2]["containers"][0]["state"], "exited")
        self.assertEqual(listing.call_count, 2)

    def test_volume_cleanup_without_confirmation_returns_400_without_execution(self):
        with patch("app.docker_manager._run") as run:
            response = asyncio.run(request("/api/docker/system", {**self.target, "action": "prune_volumes"}))
        self.assertEqual(response[0], 400)
        run.assert_not_called()

    def test_confirmed_cleanup_dispatches_once(self):
        with patch("app.docker_manager._run", return_value={"ok": True, "exited": 0, "stdout": "mock cleanup", "stderr": ""}) as run:
            response = asyncio.run(request("/api/docker/system", {**self.target, "action": "prune_volumes", "confirmed": True}))
        self.assertEqual(response[0], 200)
        self.assertEqual(response[2]["stdout"], "mock cleanup")
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.args[2], "docker system prune --volumes -f")

    def test_invalid_command_is_rejected_before_execution(self):
        with patch("app.docker_manager._run") as run:
            response = asyncio.run(request("/api/docker/system", {**self.target, "action": "prune; id"}))
        self.assertEqual(response[0], 422)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main(verbosity=2)
