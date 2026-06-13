from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib import error, parse, request


ROOT_DIR = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class GitHubRepo:
    owner: str
    name: str


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fallback GitHub branch sync through the GitHub REST API."
    )
    parser.add_argument("--branch", required=True, help="Branch name to update.")
    return parser.parse_args()


def run_git(args: list[str], *, text: bool = True, input_data: str | None = None) -> str | bytes:
    result = subprocess.run(
        ["git", *args],
        cwd=ROOT_DIR,
        input=input_data,
        text=text,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        stderr = (result.stderr or b"").decode("utf-8", errors="replace") if not text else result.stderr
        raise RuntimeError(
            f"git {' '.join(args)} failed with exit code {result.returncode}: {(stderr or '').strip()}"
        )
    return result.stdout


def parse_remote_repo(remote_url: str) -> GitHubRepo:
    trimmed = remote_url.strip()
    patterns = [
        r"^https://github\.com/(?P<owner>[^/]+)/(?P<repo>[^/.]+?)(?:\.git)?$",
        r"^git@github\.com:(?P<owner>[^/]+)/(?P<repo>[^/.]+?)(?:\.git)?$",
        r"^ssh://git@github\.com/(?P<owner>[^/]+)/(?P<repo>[^/.]+?)(?:\.git)?$",
    ]
    for pattern in patterns:
        match = re.match(pattern, trimmed)
        if match:
            return GitHubRepo(owner=match.group("owner"), name=match.group("repo"))
    raise RuntimeError(f"Unsupported GitHub remote URL: {trimmed}")


def load_github_token(repo: GitHubRepo) -> str:
    payload = f"protocol=https\nhost=github.com\npath={repo.owner}/{repo.name}.git\n\n"
    output = str(run_git(["credential", "fill"], input_data=payload))
    fields: dict[str, str] = {}
    for line in output.splitlines():
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        fields[key.strip()] = value.strip()
    token = fields.get("password", "")
    if not token:
        raise RuntimeError("Unable to load a GitHub token from git credential storage.")
    return token


def parse_git_timestamp(value: str) -> str:
    match = re.match(r"^(?P<epoch>-?\d+)\s+(?P<offset>[+-]\d{4})$", value.strip())
    if not match:
        raise RuntimeError(f"Unsupported git timestamp format: {value}")
    epoch = int(match.group("epoch"))
    offset = match.group("offset")
    sign = 1 if offset.startswith("+") else -1
    hours = int(offset[1:3])
    minutes = int(offset[3:5])
    tzinfo = timezone(sign * timedelta(hours=hours, minutes=minutes))
    return datetime.fromtimestamp(epoch, tz=tzinfo).isoformat()


def decode_text(value: bytes) -> str:
    return value.decode("utf-8")


def read_commit_info(commit_sha: str) -> dict[str, object]:
    raw_commit = bytes(run_git(["cat-file", "-p", commit_sha], text=False))
    header_blob, _, message_blob = raw_commit.partition(b"\n\n")
    headers = decode_text(header_blob).splitlines()

    tree_sha = ""
    parents: list[str] = []
    author_line = ""
    committer_line = ""
    for line in headers:
        if line.startswith("tree "):
            tree_sha = line[5:].strip()
        elif line.startswith("parent "):
            parents.append(line[7:].strip())
        elif line.startswith("author "):
            author_line = line[7:].strip()
        elif line.startswith("committer "):
            committer_line = line[10:].strip()

    author_match = re.match(r"^(?P<name>.+) <(?P<email>[^>]+)> (?P<timestamp>-?\d+ [+-]\d{4})$", author_line)
    committer_match = re.match(
        r"^(?P<name>.+) <(?P<email>[^>]+)> (?P<timestamp>-?\d+ [+-]\d{4})$",
        committer_line,
    )
    if not tree_sha or not author_match or not committer_match:
        raise RuntimeError(f"Failed to parse commit metadata for {commit_sha}.")

    return {
        "tree": tree_sha,
        "parents": parents,
        "message": decode_text(message_blob),
        "author": {
            "name": author_match.group("name"),
            "email": author_match.group("email"),
            "date": parse_git_timestamp(author_match.group("timestamp")),
        },
        "committer": {
            "name": committer_match.group("name"),
            "email": committer_match.group("email"),
            "date": parse_git_timestamp(committer_match.group("timestamp")),
        },
    }


class GitHubApi:
    def __init__(self, repo: GitHubRepo, token: str) -> None:
        self.repo = repo
        self.token = token

    def request(self, method: str, path: str, payload: dict[str, object] | None = None) -> dict[str, object]:
        url = f"https://api.github.com/repos/{self.repo.owner}/{self.repo.name}{path}"
        body = None
        headers = {
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {self.token}",
            "User-Agent": "zanhua-gpt-stable/push-fallback",
        }
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"

        req = request.Request(url, data=body, headers=headers, method=method)
        try:
            with request.urlopen(req, timeout=60) as response:
                data = response.read()
        except error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace").strip()
            raise RuntimeError(
                f"GitHub API {method} {path} failed with {exc.code}: {detail or exc.reason}"
            ) from exc
        except error.URLError as exc:
            raise RuntimeError(f"GitHub API {method} {path} failed: {exc.reason}") from exc

        if not data:
            return {}
        return json.loads(data.decode("utf-8"))

    def get_ref(self, branch: str) -> str | None:
        encoded_branch = parse.quote(f"heads/{branch}", safe="/")
        try:
            response = self.request("GET", f"/git/ref/{encoded_branch}")
        except RuntimeError as exc:
            if "failed with 404" in str(exc):
                return None
            raise
        obj = response.get("object") or {}
        sha = obj.get("sha")
        return str(sha) if sha else None

    def create_tree(self, entries: list[dict[str, str | None]], base_tree: str | None = None) -> str:
        payload: dict[str, object] = {"tree": entries}
        if base_tree:
            payload["base_tree"] = base_tree
        response = self.request("POST", "/git/trees", payload)
        return str(response["sha"])

    def create_blob(self, content: bytes) -> str:
        payload = {
            "content": base64.b64encode(content).decode("ascii"),
            "encoding": "base64",
        }
        response = self.request("POST", "/git/blobs", payload)
        return str(response["sha"])

    def create_commit(self, payload: dict[str, object]) -> str:
        response = self.request("POST", "/git/commits", payload)
        return str(response["sha"])

    def update_ref(self, branch: str, sha: str) -> None:
        encoded_branch = parse.quote(f"heads/{branch}", safe="/")
        self.request("PATCH", f"/git/refs/{encoded_branch}", {"sha": sha, "force": False})

    def create_ref(self, branch: str, sha: str) -> None:
        self.request("POST", "/git/refs", {"ref": f"refs/heads/{branch}", "sha": sha})


def is_ancestor(ancestor: str, commit: str) -> bool:
    result = subprocess.run(
        ["git", "merge-base", "--is-ancestor", ancestor, commit],
        cwd=ROOT_DIR,
        check=False,
    )
    return result.returncode == 0


def list_missing_commits(base_sha: str | None, head_sha: str) -> list[str]:
    if base_sha:
        if not is_ancestor(base_sha, head_sha):
            raise RuntimeError(
                f"Remote branch is not an ancestor of local HEAD. Refusing to force-update {head_sha}."
            )
        revision_range = f"{base_sha}..{head_sha}"
        output = str(run_git(["rev-list", "--reverse", revision_range]))
    else:
        output = str(run_git(["rev-list", "--reverse", head_sha]))
    return [line.strip() for line in output.splitlines() if line.strip()]


def list_changed_paths(base_sha: str | None, head_sha: str) -> list[tuple[str, str]]:
    if base_sha:
        output = str(run_git(["diff", "--name-status", f"{base_sha}..{head_sha}"]))
    else:
        output = str(run_git(["diff-tree", "--no-commit-id", "--name-status", "-r", head_sha]))

    changes: list[tuple[str, str]] = []
    for line in output.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        status = parts[0].strip()
        if status.startswith("R") or status.startswith("C"):
            if len(parts) >= 3:
                changes.append(("D", parts[1].strip()))
                changes.append(("A", parts[2].strip()))
            continue
        if len(parts) >= 2:
            changes.append((status[:1], parts[1].strip()))
    return changes


def git_entry(ref: str, path: str) -> tuple[str, str] | None:
    result = subprocess.run(
        ["git", "ls-tree", ref, path],
        cwd=ROOT_DIR,
        capture_output=True,
        text=True,
        check=False,
    )
    output = result.stdout.strip()
    if not output:
        return None
    header = output.split("\t", 1)[0]
    mode, entry_type, _ = header.split(" ", 2)
    return mode, entry_type


def build_tree_patch(api: GitHubApi, base_sha: str | None, head_sha: str) -> list[dict[str, str | None]]:
    entries: list[dict[str, str | None]] = []
    for status, path in list_changed_paths(base_sha, head_sha):
        if status == "D":
            entries.append({"path": path, "mode": "100644", "type": "blob", "sha": None})
            continue

        entry = git_entry(head_sha, path)
        if not entry:
            continue
        mode, entry_type = entry
        object_sha = str(run_git(["rev-parse", f"{head_sha}:{path}"])).strip()
        remote_sha = object_sha
        if entry_type == "blob":
            remote_sha = api.create_blob(bytes(run_git(["cat-file", "blob", object_sha], text=False)))
        entries.append(
            {
                "path": path,
                "mode": mode,
                "type": entry_type,
                "sha": remote_sha,
            }
        )
    return entries


def sync_branch(branch: str) -> str:
    remote_url = str(run_git(["remote", "get-url", "origin"])).strip()
    repo = parse_remote_repo(remote_url)
    token = load_github_token(repo)
    api = GitHubApi(repo, token)

    head_sha = str(run_git(["rev-parse", "HEAD"])).strip()
    remote_tip = api.get_ref(branch)
    if remote_tip == head_sha:
        return head_sha

    commits = list_missing_commits(remote_tip, head_sha)
    created_commits: dict[str, str] = {}
    target_sha = remote_tip or head_sha

    for local_sha in commits:
        info = read_commit_info(local_sha)
        parent_shas = [
            created_commits.get(parent_sha, parent_sha)
            for parent_sha in info["parents"]  # type: ignore[index]
        ]
        base_parent = str(info["parents"][0]) if info["parents"] else None  # type: ignore[index]
        base_tree = None
        if parent_shas:
            base_tree = str(read_commit_info(base_parent)["tree"]) if base_parent else None
        tree_sha = api.create_tree(build_tree_patch(api, base_parent, local_sha), base_tree)
        commit_payload = {
            "message": info["message"],
            "tree": tree_sha,
            "parents": parent_shas,
            "author": info["author"],
            "committer": info["committer"],
        }
        remote_commit_sha = api.create_commit(commit_payload)
        created_commits[local_sha] = remote_commit_sha
        target_sha = remote_commit_sha

    if remote_tip:
        api.update_ref(branch, target_sha)
    else:
        api.create_ref(branch, target_sha)
    return target_sha


def main() -> int:
    args = parse_args()
    try:
        remote_sha = sync_branch(args.branch)
    except Exception as exc:  # pragma: no cover - surfaced to caller
        print(str(exc), file=sys.stderr)
        return 1

    print(f"GitHub API fallback updated '{args.branch}' to {remote_sha}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
