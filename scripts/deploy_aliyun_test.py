from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path


SCRIPT_PATH = Path(__file__).with_name("deploy-aliyun.py")
SPEC = importlib.util.spec_from_file_location("deploy_aliyun", SCRIPT_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class DeployAliyunScriptTests(unittest.TestCase):
    def test_excludes_runtime_and_secret_paths_from_package(self) -> None:
        self.assertTrue(MODULE.should_exclude("node_modules/pkg/index.js"))
        self.assertTrue(MODULE.should_exclude(".git/config"))
        self.assertTrue(MODULE.should_exclude("qmt.config.json"))
        self.assertTrue(MODULE.should_exclude(".env.production"))
        self.assertFalse(MODULE.should_exclude("src/app.js"))
        self.assertFalse(MODULE.should_exclude("package-lock.json"))

    def test_remote_deploy_script_installs_dependencies_and_restarts_systemd_service(self) -> None:
        args = MODULE.parse_args(
            [
                "--host",
                "example.com",
                "--remote-root",
                "/opt/trade-site",
                "--app-port",
                "5173",
                "--service-name",
                "trade-site",
            ]
        )

        script = MODULE.build_remote_deploy_script(args, "/tmp/trade-site.tar.gz", "20260508230000")

        self.assertIn("tar -xzf /tmp/trade-site.tar.gz -C /opt/trade-site/releases/20260508230000", script)
        self.assertIn("npm ci --omit=dev", script)
        self.assertIn("Environment=HOST=0.0.0.0", script)
        self.assertIn("Environment=PORT=5173", script)
        self.assertIn("systemctl restart trade-site", script)
        self.assertIn("curl -fsS http://127.0.0.1:5173/api/health", script)

    def test_validate_args_requires_host(self) -> None:
        args = MODULE.parse_args([])
        args.host = ""

        with self.assertRaises(SystemExit):
            MODULE.validate_args(args)


if __name__ == "__main__":
    unittest.main()
