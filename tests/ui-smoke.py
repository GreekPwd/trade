from pathlib import Path

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
from playwright.sync_api import sync_playwright


EDGE_PATH = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")
APP_URL = "http://127.0.0.1:5173/"


def text(page, selector: str) -> str:
    return page.locator(selector).inner_text().strip()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        headless=True,
        executable_path=str(EDGE_PATH),
    )
    page = browser.new_page(viewport={"width": 1440, "height": 1600})

    try:
        page.goto(APP_URL, wait_until="load", timeout=15000)
        page.wait_for_timeout(1500)

        assert page.title() == "A股交易体系模型"
        assert text(page, ".topbar-title strong") == "A股交易体系模型"
        nav_tabs = page.locator(".workspace-tab")
        assert nav_tabs.count() >= 5
        assert page.locator('.workspace-tab.is-active[data-section="technical"]').count() == 1
        assert page.locator("#nav-technical-meta").count() == 1
        assert page.locator("#nav-qmt-meta").count() == 1
        assert text(page, ".workspace-panel.is-active h2") == "技术分析工作台"
        assert "个股研究台" in page.locator(".research-controls-panel .table-head strong").first.inner_text().strip()
        quick_actions = text(page, ".research-inline-actions")
        assert "导入观察列表" in quick_actions
        assert "加载 QMT 持仓" in quick_actions
        assert "返回样例池" in quick_actions
        assert "QMT 持仓" in page.locator(".qmt-head strong").first.inner_text().strip()
        assert page.locator("#market-screener-list").count() == 1
        assert page.locator("#market-screener-list .screen-card").count() == 0
        qmt_config_titles = page.locator(".qmt-config-card summary strong")
        assert "QMT 配置" in qmt_config_titles.nth(0).inner_text().strip()
        assert page.locator("#qmt-load-config-button").count() == 1
        assert page.locator("#qmt-save-config-button").count() == 1
        assert "飞书机器人" in qmt_config_titles.nth(1).inner_text().strip()
        assert page.locator("#feishu-load-config-button").count() == 1
        assert page.locator("#feishu-save-config-button").count() == 1
        assert page.locator("#feishu-test-button").count() == 1
        assert page.locator("#feishu-send-report-button").count() == 1
        assert page.locator("#feishu-minimum-severity").input_value() in {"high", "medium"}
        assert text(page, "#alert-log-summary") in {"暂无提醒日志", "最近 0 条提醒"}
        report_titles = page.locator(".qmt-report-card .table-head strong")
        assert "提醒日志" in report_titles.nth(0).inner_text().strip()
        assert "持仓体检报告" in report_titles.nth(1).inner_text().strip()
        assert "清空日志" in text(page, "#clear-alert-log-button")
        assert "导出报告" in text(page, "#qmt-export-button")
        assert page.locator('.qmt-filter-chip[data-qmt-filter="all"]').count() == 1

        initial_mode = text(page, "#regime-mode")
        assert initial_mode == "均衡"
        assert text(page, "#analysis-trend-state") in {"多头趋势", "震荡偏强", "观望"}
        page.wait_for_function(
            "() => document.querySelector('#analysis-stock-name')?.textContent.includes('沪电股份 技术图谱（截至')",
            timeout=20000,
        )
        assert "行情日期：" in page.locator("#analysis-levels").inner_text().strip()

        first_row = page.locator(".candidate-row").first.inner_text().strip()
        assert "模型" in first_row
        assert "技术" in first_row

        page.locator('.workspace-tab[data-section="market"]').click()
        page.wait_for_timeout(100)
        assert text(page, ".workspace-panel.is-active h2") == "市场环境"
        assert page.locator("#market-screener-market-list").count() == 1
        assert "成交量前100" in text(page, "#market-screener-market-summary")
        page.wait_for_timeout(4000)
        if page.locator("#market-screener-list .screen-compact-item").count() >= 1:
            compact_screen_card = page.locator("#market-screener-list .screen-compact-card").first.inner_text().strip()
            assert "RSI" not in compact_screen_card
            assert page.locator("#market-screener-list .screen-compact-add").count() >= 1
        if page.locator("#market-screener-market-list .screen-item").count() >= 1:
            first_screen_card = page.locator("#market-screener-market-list .screen-card").first.inner_text().strip()
            assert "技术分" in first_screen_card
            assert "RSI" in first_screen_card
            assert "量能比" in first_screen_card

        page.locator('.workspace-tab[data-section="technical"]').click()
        page.wait_for_timeout(100)
        assert text(page, ".workspace-panel.is-active h2") == "技术分析工作台"

        page.locator('.workspace-tab[data-section="market"]').click()
        page.wait_for_timeout(100)
        for slider_id in ["trend", "turnover", "northbound", "limitBreakout", "breadth", "policy"]:
            page.locator(f"#{slider_id}").evaluate(
                "(node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }",
                "20",
            )

        page.wait_for_timeout(150)
        assert page.locator("#trend").input_value() == "20"
        assert page.locator("#policy").input_value() == "20"

        page.locator('.workspace-tab[data-section="candidates"]').click()
        page.wait_for_timeout(100)

        candidate_rows = page.locator(".candidate-row")
        candidate_count = candidate_rows.count()
        assert candidate_count >= 4
        page.locator('.candidate-row[data-candidate="赛力斯"]').click()
        page.wait_for_timeout(150)

        page.locator('.workspace-tab[data-section="technical"]').click()
        page.wait_for_timeout(100)

        assert "技术图谱" in text(page, "#analysis-stock-name")
        assert text(page, "#analysis-action-label") in {"等待修复", "区间观察", "减仓/离场"}

        page.locator('.workspace-tab[data-section="risk"]').click()
        page.wait_for_timeout(100)

        page.locator("#capital").fill("0")
        page.wait_for_timeout(150)

        assert len(text(page, "#risk-max-loss")) >= 1
        assert len(text(page, "#risk-position-value")) >= 1

        page.locator('.workspace-tab[data-section="technical"]').click()
        page.wait_for_timeout(100)

        previous_feedback = text(page, "#research-feedback")
        page.locator("#stock-query").fill("600519")
        page.wait_for_function(
            "(previous) => { const text = document.querySelector('#research-feedback')?.textContent || ''; return text != previous; }",
            arg=previous_feedback,
            timeout=20000,
        )
        feedback = text(page, "#research-feedback")
        assert len(feedback) > 0
        assert page.locator("#stock-query").input_value() == "600519"
        current_analysis_title = text(page, "#analysis-stock-name")
        assert "技术图谱" in current_analysis_title
        assert page.locator("#stock-query").input_value() == "600519"

        page.wait_for_timeout(4000)
        screener_items = page.locator("#market-screener-list .screen-compact-item")
        if screener_items.count() >= 1:
            page.locator("#market-screener-list .screen-compact-add").first.click()
            page.wait_for_timeout(150)
            assert "已加入观察池" in text(page, "#research-feedback")

        page.screenshot(path="assets/ui-smoke.png", full_page=True)
        print("UI smoke test passed.")
    except PlaywrightTimeoutError as exc:
        raise AssertionError(f"UI smoke test timed out: {exc}") from exc
    finally:
        browser.close()
