from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
SCRIPT_PATH = ROOT_DIR / "scripts" / "deploy-all.ps1"
PUSH_SCRIPT_PATH = ROOT_DIR / "scripts" / "push-github.ps1"
DEPLOY_SCRIPT_PATH = ROOT_DIR / "scripts" / "deploy-aliyun.py"


STUB_SCRIPT = r"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path


LOG_PATH = Path(os.environ["TEST_STUB_LOG"])


def log_call(tool: str, args: list[str]) -> None:
    with LOG_PATH.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps({"tool": tool, "args": args}) + "\n")


def main() -> int:
    tool = sys.argv[1]
    args = sys.argv[2:]
    log_call(tool, args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
"""


class DeployAllScriptTests(unittest.TestCase):
    def run_script(self, *args: str) -> tuple[subprocess.CompletedProcess[str], list[dict[str, object]]]:
        with tempfile.TemporaryDirectory() as temp_dir:
            temp_path = Path(temp_dir)
            log_path = temp_path / "calls.jsonl"
            stub_path = temp_path / "stub.py"

            log_path.write_text("", encoding="utf-8")
            stub_path.write_text(STUB_SCRIPT, encoding="utf-8")

            for tool in ("npm", "powershell", "python"):
                (temp_path / f"{tool}.cmd").write_text(
                    f'@echo off\r\n"{sys.executable}" "%~dp0stub.py" {tool} %*\r\n',
                    encoding="ascii",
                )

            environment = os.environ.copy()
            environment["PATH"] = f"{temp_path}{os.pathsep}{environment['PATH']}"
            environment["TEST_STUB_LOG"] = str(log_path)

            result = subprocess.run(
                ["powershell.exe", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT_PATH), *args],
                cwd=ROOT_DIR,
                capture_output=True,
                text=True,
                env=environment,
                check=False,
            )
            calls = [json.loads(line) for line in log_path.read_text(encoding="utf-8").splitlines() if line]
            return result, calls

    def test_runs_tests_pushes_then_deploys(self) -> None:
        result, calls = self.run_script("--host", "example.com")

        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertEqual(calls[0]["args"], ["test"])
        self.assertEqual(
            calls[1]["args"],
            [
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(PUSH_SCRIPT_PATH),
                "-Remote",
                "origin",
                "-NoVerify",
            ],
        )
        self.assertEqual(calls[2]["args"], [str(DEPLOY_SCRIPT_PATH), "--skip-tests", "--host", "example.com"])

    def test_forwards_branch_message_and_skips_tests(self) -> None:
        result, calls = self.run_script(
            "-SkipTests",
            "-Branch",
            "main",
            "-Message",
            "deploy: release",
            "--host",
            "example.com",
        )

        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertEqual(calls[0]["tool"], "powershell")
        self.assertIn("-Branch", calls[0]["args"])
        self.assertIn("main", calls[0]["args"])
        self.assertIn("-Message", calls[0]["args"])
        self.assertIn("deploy: release", calls[0]["args"])
        self.assertEqual(calls[1]["args"], [str(DEPLOY_SCRIPT_PATH), "--skip-tests", "--host", "example.com"])


if __name__ == "__main__":
    unittest.main()
