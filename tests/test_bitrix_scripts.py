import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from app.config import ConfigError, load_config, render_command


class BitrixScriptTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.target = self.root / "web site ' ; echo injected ; $HOME"
        self.target.mkdir()
        self.log = self.root / "owner.log"
        self.env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "OWNER_LOG": str(self.log)}
        self.stub("wget", '#!/bin/sh\n[ "$1" = -O ] || exit 2\nprintf "%s" "downloaded:$3" > "$2"\nexit "${WGET_EXIT:-0}"\n')
        self.stub("chown", '#!/bin/sh\nprintf "%s\\n" "$*" >> "$OWNER_LOG"\nexit "${CHOWN_EXIT:-0}"\n')

    def stub(self, name, text):
        path = self.bin / name
        path.write_text(text)
        path.chmod(0o755)

    def command(self, action, config="servers.yml"):
        return load_config(Path("/app/config") / config).command_by_id("install_bitrix_" + action)

    def run_script(self, action, **env):
        shell = render_command(self.command(action), {"target_dir": str(self.target)})
        return subprocess.run(["/bin/sh", "-c", shell], env={**self.env, **env}, capture_output=True, text=True)

    def test_both_scripts_use_selected_directory_and_owner(self):
        for action, url in (
            ("restore", "https://www.1c-bitrix.ru/download/scripts/restore.php"),
            ("devset", "https://tech.onpeak.su/scripts/devset.php"),
        ):
            with self.subTest(action=action):
                result = self.run_script(action)
                self.assertEqual(result.returncode, 0, result.stderr)
                target = self.target / f"{action}.php"
                self.assertEqual(target.read_text(), "downloaded:" + url)
                self.assertEqual(target.stat().st_mode & 0o777, 0o644)
                self.assertIn(f"bitrix:bitrix .{action}.php.", self.log.read_text())
                self.assertFalse(list(self.target.glob(f".{action}.php.*")))

    def test_download_or_chown_failure_preserves_existing_file(self):
        for action in ("restore", "devset"):
            target = self.target / f"{action}.php"
            for failure in ({"WGET_EXIT": "8"}, {"CHOWN_EXIT": "1"}):
                with self.subTest(action=action, failure=failure):
                    target.write_text("existing file")
                    result = self.run_script(action, **failure)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(target.read_text(), "existing file")
                    self.assertFalse(list(self.target.glob(f".{action}.php.*")))

    def test_destination_is_required_and_absolute_in_both_configs(self):
        for config in ("servers.yml", "servers.example.yml"):
            for action in ("restore", "devset"):
                command = self.command(action, config)
                for params in ({}, {"target_dir": "relative"}, {"target_dir": "/a\nb"}):
                    with self.subTest(config=config, action=action, params=params), self.assertRaises(ConfigError):
                        render_command(command, params)

    def test_target_symlink_is_replaced_without_touching_referent(self):
        referent = self.root / "original.txt"
        referent.write_text("not a target")
        (self.target / "restore.php").symlink_to(referent)
        result = self.run_script("restore")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.target / "restore.php").is_symlink())
        self.assertEqual(referent.read_text(), "not a target")


if __name__ == "__main__":
    unittest.main()
