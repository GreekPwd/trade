from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
SCRIPT_PATH = ROOT_DIR / "scripts" / "push-github.ps1"


STUB_SCRIPT = r"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path


CONFIG = json.loads(Path(os.environ["TEST_STUB_CONFIG"]).read_text(encoding="utf-8"))
LOG_PATH = Path(os.environ["TEST_STUB_LOG"])


def log_call(tool: str, args: list[str]) -> None:
    with LOG_PATH.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps({"tool": tool, "args": args}) + "\n")


def normalize_git_args(args: list[str]) -> list[str]:
    normalized: list[str] = []
    index = 0
    while index < len(args):
        if args[index] == "-c" and index + 1 < len(args):
            index += 2
            continue
        normalized.append(args[index])
        index += 1
    return normalized


def handle_git(args: list[str]) -> int:
    args = normalize_git_args(args)
    log_call("git", args)

    if args == ["rev-parse", "--is-inside-work-tree"]:
        sys.stdout.write("true\n")
        return 0
    if args == ["remote", "get-url", "origin"]:
        sys.stdout.write("https://github.com/example/repo.git\n")
        return 0
    if args == ["branch", "--show-current"]:
        sys.stdout.write(CONFIG.get("branch", "main") + "\n")
        return 0
    if args == ["status", "--porcelain"]:
        sys.stdout.write(CONFIG.get("status", ""))
        return 0
    if args == ["add", "-A"]:
        return 0
    if args == ["diff", "--cached", "--name-only"]:
        sys.stdout.write(CONFIG.get("staged", ""))
        return 0
    if len(args) >= 3 and args[0] == "commit" and args[1] == "-m":
        return int(CONFIG.get("commit_exit_code", 0))
    if args == ["rev-parse", "HEAD"]:
        sys.stdout.write(CONFIG.get("head", "abc123") + "\n")
        return 0
    if len(args) == 3 and args[:2] == ["push", "origin"]:
        return int(CONFIG.get("push_exit_code", 0))

    sys.stderr.write(f"Unexpected git command: {args}\n")
    return 1


def handle_npm(args: list[str]) -> int:
    log_call("npm", args)
    return int(CONFIG.get("npm_exit_code", 0))


def handle_python(args: list[str]) -> int:
    log_call("python", args)
    return int(CONFIG.get("python_exit_code", 0))


def main() -> int:
    tool = sys.argv[1]
    args = sys.argv[2:]
    if tool == "git":
        return handle_git(args)
    if tool == "npm":
        return handle_npm(args)
    if tool == "python":
        return handle_python(args)
    sys.stderr.write(f"Unexpected tool: {tool}\n")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
"""


class PushGithubScriptTests(unittest.TestCase):
    def run_script(self, config: dict[str, object], *args: str) -> tuple[subprocess.CompletedProcess[str], list[dict[str, object]]]:
        with tempfile.TemporaryDirectory() as temp_dir:
            temp_path = Path(temp_dir)
            config_path = temp_path / "config.json"
            log_path = temp_path / "calls.jsonl"
            stub_path = temp_path / "stub.py"

            config_path.write_text(json.dumps(config), encoding="utf-8")
            log_path.write_text("", encoding="utf-8")
            stub_path.write_text(STUB_SCRIPT, encoding="utf-8")

            for tool in ("git", "npm", "python"):
                (temp_path / f"{tool}.cmd").write_text(
                    f'@echo off\r\n"{sys.executable}" "%~dp0stub.py" {tool} %*\r\n',
                    encoding="ascii",
                )

            environment = os.environ.copy()
            environment["PATH"] = f"{temp_path}{os.pathsep}{environment['PATH']}"
            environment["TEST_STUB_CONFIG"] = str(config_path)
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

    def test_runs_tests_then_pushes_current_head_when_clean(self) -> None:
        result, calls = self.run_script({"status": ""})

        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertEqual(
            [call["args"] for call in calls],
            [
                ["rev-parse", "--is-inside-work-tree"],
                ["remote", "get-url", "origin"],
                ["branch", "--show-current"],
                ["test"],
                ["status", "--porcelain"],
                ["rev-parse", "HEAD"],
                ["push", "origin", "HEAD:main"],
            ],
        )
        self.assertIn("GitHub push complete.", result.stdout)

    def test_commits_local_changes_before_push(self) -> None:
        result, calls = self.run_script({"status": " M package.json\n", "staged": "package.json\n"}, "-NoVerify")

        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertEqual(calls[3]["args"], ["status", "--porcelain"])
        self.assertEqual(calls[4]["args"], ["add", "-A"])
        self.assertEqual(calls[5]["args"], ["diff", "--cached", "--name-only"])
        self.assertEqual(calls[6]["args"][:2], ["commit", "-m"])
        self.assertEqual(calls[8]["args"], ["push", "origin", "HEAD:main"])

    def test_no_commit_fails_when_dirty(self) -> None:
        result, calls = self.run_script({"status": " M package.json\n"}, "-NoVerify", "-NoCommit")

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(calls[-1]["args"], ["status", "--porcelain"])

    def test_uses_api_fallback_when_git_push_fails(self) -> None:
        result, calls = self.run_script({"status": "", "push_exit_code": 1}, "-NoVerify")

        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertEqual(calls[-2]["args"], ["push", "origin", "HEAD:main"])
        self.assertEqual(calls[-1]["tool"], "python")
        self.assertEqual(calls[-1]["args"][-2:], ["--branch", "main"])


if __name__ == "__main__":
    unittest.main()
