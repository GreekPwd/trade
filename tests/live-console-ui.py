from pathlib import Path
import os
import subprocess
import time
import urllib.request

from playwright.sync_api import sync_playwright


EDGE_PATH = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
APP_PORT = 5187
APP_URL = f"http://127.0.0.1:{APP_PORT}/"


def wait_for_server(url: str, timeout: float = 12.0) -> None:
    deadline = time.time() + timeout
    last_error = None

    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{url}api/health", timeout=1.0) as response:
                if response.status == 200:
                    return
        except Exception as exc:  # pragma: no cover - diagnostic only
            last_error = exc
        time.sleep(0.25)

    raise RuntimeError(f"Server did not start: {last_error}")


env = {
    **os.environ,
    "PORT": str(APP_PORT),
    "HOST": "127.0.0.1",
}
server = subprocess.Popen(
    ["node", "server.js"],
    cwd=Path(__file__).resolve().parents[1],
    env=env,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)

try:
    wait_for_server(APP_URL)
except Exception:
    server.terminate()
    raise

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        headless=True,
        executable_path=str(EDGE_PATH),
    )
    page = browser.new_page(viewport={"width": 1440, "height": 1100})

    try:
        page.goto(APP_URL, wait_until="load", timeout=15000)
        page.wait_for_timeout(1500)
        strategies = page.request.get(f"{APP_URL}api/strategies")
        assert strategies.ok, "server must expose /api/strategies; restart the dev server if this fails"
        page.wait_for_function(
            "() => document.querySelector('#analysis-stock-name')?.textContent.includes('2026-06')",
            timeout=30000,
        )
        assert "2026-04" not in page.locator("#analysis-stock-name").inner_text()
        page.locator('.workspace-tab[data-section="live"]').click()
        page.wait_for_timeout(500)

        assert page.locator(".workspace-panel.is-active h2").inner_text().strip() == "Live 控制台"
        page.wait_for_function(
            "() => document.querySelector('#live-strategy-select')?.options.length > 0",
            timeout=10000,
        )
        assert page.locator("#live-status-label").inner_text().strip() in {"RUNNING", "HALTED", "UNKNOWN"}
        assert page.locator("#live-strategy-select").input_value() in {
            "dragon_picker",
            "dragon_momentum",
            "turtle_donchian",
            "grid_classic",
        }

        page.locator("#live-evaluate-button").click()
        page.wait_for_function(
            "() => document.querySelector('#live-risk-decision')?.textContent !== 'pending'",
            timeout=10000,
        )

        assert page.locator("#live-signal-badge").inner_text().strip() in {"BUY", "HOLD", "SELL"}
        assert page.locator("#live-risk-decision").inner_text().strip() in {"approve", "reject", "halt"}
        assert "rules passed" in page.locator("#live-risk-rules").inner_text().strip()
        print("Live console UI test passed.")
    finally:
        browser.close()
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
