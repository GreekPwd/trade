from __future__ import annotations

import argparse
import fnmatch
import os
import shlex
import shutil
import subprocess
import sys
import tarfile
from datetime import datetime, timezone
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[1]
TEMP_DIR = ROOT_DIR / "temp"
ARCHIVE_PATH = TEMP_DIR / "trade-site-deploy.tar.gz"

EXCLUDE_PATTERNS = (
    ".git",
    ".git/*",
    ".omx",
    ".omx/*",
    "node_modules",
    "node_modules/*",
    "temp",
    "temp/*",
    "server.log",
    "server.err.log",
    "qmt.config.json",
    ".env",
    ".env.*",
)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Deploy this A-share trading system site to an Alibaba Cloud Linux server."
    )
    parser.add_argument("--host", default=os.environ.get("ALIYUN_HOST", ""), help="Aliyun server host/IP.")
    parser.add_argument("--user", default=os.environ.get("ALIYUN_USER", "root"), help="SSH username.")
    parser.add_argument("--port", default=int(os.environ.get("ALIYUN_PORT", "22")), type=int, help="SSH port.")
    parser.add_argument("--identity-file", default=os.environ.get("ALIYUN_SSH_KEY", ""), help="SSH private key path.")
    parser.add_argument("--remote-root", default=os.environ.get("ALIYUN_REMOTE_ROOT", "/opt/trade-site"))
    parser.add_argument("--app-port", default=int(os.environ.get("ALIYUN_APP_PORT", "5173")), type=int)
    parser.add_argument("--service-name", default=os.environ.get("ALIYUN_SERVICE_NAME", "trade-site"))
    parser.add_argument("--skip-tests", action="store_true", help="Skip local npm test before packaging.")
    parser.add_argument("--keep-releases", default=5, type=int, help="Number of releases to keep on the server.")
    return parser.parse_args(argv)


def resolve_executable(name: str) -> str:
    candidates = [name]
    if os.name == "nt" and not Path(name).suffix:
        candidates = [f"{name}.cmd", f"{name}.exe", name]

    for candidate in candidates:
        resolved = shutil.which(candidate)
        if resolved:
            return resolved

    return name


def run_local(command: list[str], *, cwd: Path = ROOT_DIR) -> None:
    resolved = [resolve_executable(command[0]), *command[1:]]
    print(f"[local] {' '.join(resolved)}")
    subprocess.run(resolved, cwd=cwd, check=True)


def should_exclude(relative_path: str) -> bool:
    normalized = relative_path.replace("\\", "/")
    return any(fnmatch.fnmatch(normalized, pattern) for pattern in EXCLUDE_PATTERNS)


def create_archive() -> Path:
    TEMP_DIR.mkdir(parents=True, exist_ok=True)
    if ARCHIVE_PATH.exists():
        ARCHIVE_PATH.unlink()

    with tarfile.open(ARCHIVE_PATH, "w:gz") as archive:
        for path in ROOT_DIR.rglob("*"):
            relative = path.relative_to(ROOT_DIR).as_posix()
            if should_exclude(relative):
                continue
            archive.add(path, arcname=relative, recursive=False)

    print(f"[local] packaged {ARCHIVE_PATH}")
    return ARCHIVE_PATH


def ssh_base_args(args: argparse.Namespace) -> list[str]:
    result = ["-p", str(args.port), "-o", "StrictHostKeyChecking=accept-new"]
    if args.identity_file:
        result.extend(["-i", args.identity_file])
    return result


def scp_base_args(args: argparse.Namespace) -> list[str]:
    result = ["-P", str(args.port), "-o", "StrictHostKeyChecking=accept-new"]
    if args.identity_file:
        result.extend(["-i", args.identity_file])
    return result


def remote_target(args: argparse.Namespace) -> str:
    return f"{args.user}@{args.host}"


def run_remote(args: argparse.Namespace, command: str) -> None:
    ssh = resolve_executable("ssh")
    full_command = [ssh, *ssh_base_args(args), remote_target(args), command]
    print(f"[remote] {command}")
    subprocess.run(full_command, check=True)


def upload_archive(args: argparse.Namespace, archive_path: Path, remote_archive: str) -> None:
    scp = resolve_executable("scp")
    destination = f"{remote_target(args)}:{remote_archive}"
    command = [scp, *scp_base_args(args), str(archive_path), destination]
    print(f"[remote] upload {archive_path} -> {destination}")
    subprocess.run(command, check=True)


def quote(value: str) -> str:
    return shlex.quote(value)


def build_remote_deploy_script(args: argparse.Namespace, remote_archive: str, release_name: str) -> str:
    remote_root = args.remote_root.rstrip("/")
    service_name = args.service_name
    app_port = args.app_port
    keep_releases = max(args.keep_releases, 1)
    current_dir = f"{remote_root}/current"
    releases_dir = f"{remote_root}/releases"
    release_dir = f"{releases_dir}/{release_name}"

    service_file = f"""\n[Unit]\nDescription=A-share trading system site\nAfter=network.target\n\n[Service]\nType=simple\nWorkingDirectory={current_dir}\nEnvironment=NODE_ENV=production\nEnvironment=HOST=0.0.0.0\nEnvironment=PORT={app_port}\nExecStart=/usr/bin/env node server.js\nRestart=always\nRestartSec=5\n\n[Install]\nWantedBy=multi-user.target\n""".lstrip()

    commands = [
        "set -euo pipefail",
        f"mkdir -p {quote(releases_dir)}",
        f"rm -rf {quote(release_dir)}",
        f"mkdir -p {quote(release_dir)}",
        f"tar -xzf {quote(remote_archive)} -C {quote(release_dir)}",
        f"cd {quote(release_dir)}",
        "npm ci --omit=dev",
        f"ln -sfn {quote(release_dir)} {quote(current_dir)}",
        f"cat > /etc/systemd/system/{quote(service_name)}.service <<'EOF'\n{service_file}EOF",
        "systemctl daemon-reload",
        f"systemctl enable {quote(service_name)}",
        f"systemctl restart {quote(service_name)}",
        "sleep 2",
        f"curl -fsS http://127.0.0.1:{app_port}/api/health",
        f"find {quote(releases_dir)} -mindepth 1 -maxdepth 1 -type d | sort -r | tail -n +{keep_releases + 1} | xargs -r rm -rf",
        f"rm -f {quote(remote_archive)}",
    ]
    return "\n".join(commands)


def validate_args(args: argparse.Namespace) -> None:
    if not args.host:
        raise SystemExit("Missing --host. Pass --host <ip-or-domain> or set ALIYUN_HOST.")


def main() -> None:
    args = parse_args()
    validate_args(args)

    if not args.skip_tests:
        run_local(["npm", "test"])

    archive = create_archive()
    release_name = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    remote_archive = f"/tmp/trade-site-{release_name}.tar.gz"

    upload_archive(args, archive, remote_archive)
    run_remote(args, build_remote_deploy_script(args, remote_archive, release_name))

    print("Aliyun deployment complete.")
    print(f"Service: {args.service_name}")
    print(f"Remote root: {args.remote_root}")
    print(f"Health: http://{args.host}:{args.app_port}/api/health")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        raise SystemExit(exc.returncode) from exc
