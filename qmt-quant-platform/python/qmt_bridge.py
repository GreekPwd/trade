from __future__ import annotations

import json
import sys
from pathlib import Path


DEFAULT_INSTALL_PATH = r"D:\workspace\JHJZSP\JHJZSP"


def status() -> dict[str, object]:
    install_path = Path(DEFAULT_INSTALL_PATH)
    return {
        "ok": True,
        "connected": False,
        "code": "MOCK_MODE",
        "mode": "mock",
        "installPath": DEFAULT_INSTALL_PATH,
        "installPathExists": install_path.exists(),
        "message": "QMT bridge is in mock mode. Log in to JHJZSP later to validate xtquant connectivity.",
    }


def main(argv: list[str]) -> int:
    command = argv[1] if len(argv) > 1 else "status"
    if command != "status":
        print(
            json.dumps(
                {
                    "ok": False,
                    "code": "UNSUPPORTED_COMMAND",
                    "message": f"Unsupported bridge command: {command}",
                },
                ensure_ascii=False,
            )
        )
        return 2

    print(json.dumps(status(), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
