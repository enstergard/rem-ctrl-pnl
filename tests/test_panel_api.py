import json
import os
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import uuid

from app.config import AppConfig, Server
from app.ssh_runner import _open_connection


@unittest.skipUnless(os.environ.get("REM_CTRL_FEATURE_TEST_HOST"), "Requires disposable SSH feature fixture")
class PanelAPIIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.target = {
            "host": os.environ["REM_CTRL_FEATURE_TEST_HOST"], "user": "root", "port": 2222,
            "password": "lab-features-password",
        }
        self.base_url = os.environ.get("REM_CTRL_FEATURE_TEST_API", "http://127.0.0.1:8000")
        self.connection = _open_connection(AppConfig([], []), Server(
            "fixture", "fixture", self.target["host"], "root", 2222,
            {"password": self.target["password"], "look_for_keys": False},
        ))
        self.sftp = self.connection.sftp()
        self.path = "/tmp/rem-ctrl-api-test-" + uuid.uuid4().hex
        self.sftp.mkdir(self.path)

    def tearDown(self):
        self.connection.run(f"rm -rf -- {self.path}", hide=True)
        self.connection.close()

    def post(self, route, **fields):
        request = Request(
            self.base_url + route,
            data=json.dumps({"one_time_server": self.target, **fields}).encode(),
            headers={"Content-Type": "application/json"},
        )
        return urlopen(request, timeout=20)

    def data(self, route, **fields):
        with self.post(route, **fields) as response:
            return json.load(response)

    def test_file_read_edit_permissions_download_delete(self):
        path = self.path + "/file.txt"
        with self.sftp.open(path, "w") as handle:
            handle.write("initial")
        self.assertEqual(self.data("/api/sftp/read", path=path)["content"], "initial")
        content = "Отредактировано через SFTP\n"
        self.data("/api/sftp/write", path=path, content=content)
        self.assertEqual(self.data("/api/sftp/read", path=path)["content"], content)
        self.data("/api/sftp/chmod", path=path, mode="0640")
        self.assertEqual(self.sftp.stat(path).st_mode & 0o777, 0o640)
        with self.post("/api/sftp/download", path=path) as response:
            self.assertEqual(response.read(), content.encode())
            self.assertIn("attachment", response.headers["Content-Disposition"])
        self.data("/api/sftp/delete", path=path)
        with self.assertRaises(FileNotFoundError):
            self.sftp.stat(path)

    def test_docker_list_matches_real_daemon(self):
        result = self.data("/api/docker/list")
        self.assertTrue(result["docker_available"], result)
        self.assertTrue(result["daemon_available"], result)
        target = next(item for item in result["containers"] if item["name"] == "rem-ctrl-feature-target")
        self.assertEqual(target["state"], "running")
        self.assertEqual(len(target["id"]), 64)

    def test_transfer_between_two_ssh_endpoints(self):
        path = self.path + "/transfer.txt"
        with self.sftp.open(path, "w") as handle:
            handle.write("relay through local panel")
        payload = {
            "source": self.target, "dest": {**self.target, "port": 2223},
            "paths": [path], "dest_dir": self.path + "/destination",
        }
        request = Request(
            self.base_url + "/api/sftp/transfer", data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urlopen(request, timeout=20) as response:
            events = [json.loads(line) for line in response]
        self.assertTrue(events[-1]["ok"], events)
        with self.sftp.open(self.path + "/destination/transfer.txt") as handle:
            self.assertEqual(handle.read(), b"relay through local panel")

    def test_docker_missing_cli(self):
        original = "/usr/bin/docker"
        hidden = "/usr/bin/docker.rem-ctrl-test-disabled"
        self.sftp.rename(original, hidden)
        try:
            result = self.data("/api/docker/list")
            self.assertFalse(result["docker_available"])
            self.assertFalse(result["daemon_available"])
        finally:
            self.sftp.rename(hidden, original)

    def test_docker_rejects_invalid_actions_and_ids(self):
        for fields in (
            {"container_id": "a" * 64, "action": "rm"},
            {"container_id": "a" * 64 + ";id", "action": "stop"},
        ):
            with self.subTest(fields=fields), self.assertRaises(HTTPError) as caught:
                self.data("/api/docker/action", **fields)
            self.assertEqual(caught.exception.code, 422)


if __name__ == "__main__":
    unittest.main(verbosity=2)
