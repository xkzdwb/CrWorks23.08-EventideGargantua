#!/usr/bin/env python3
"""Phone-size layout smoke test for EVENTIDE."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / (sys.argv[1] if len(sys.argv) > 1 else "Eventide.html")
PREFIX = "preview-mobile-v21" if "V2.1" in PAGE.name else "preview-mobile-v2" if "V2" in PAGE.name else "preview-mobile"


def main() -> int:
    if not PAGE.exists():
        print(f"missing {PAGE}", file=sys.stderr)
        return 2

    console = []
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="msedge",
            headless=True,
            args=["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-gpu"],
        )
        context = browser.new_context(
            viewport={"width": 390, "height": 844},
            device_scale_factor=1,
            is_mobile=True,
            has_touch=True,
        )
        page = context.new_page()
        page.on("console", lambda msg: console.append({"type": msg.type, "text": msg.text}))
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.goto(PAGE.as_uri(), wait_until="load")
        page.wait_for_function("window.__eventideReady === true", timeout=45000)
        page.wait_for_timeout(2200)
        page.screenshot(path=str(ROOT / f"{PREFIX}.png"))

        info = page.evaluate("window.__eventide.info")
        overflow = page.evaluate(
            """() => ({
                viewport: window.innerWidth,
                scrollWidth: document.documentElement.scrollWidth,
                innerHeight: window.innerHeight,
                scrollHeight: document.documentElement.scrollHeight,
            })"""
        )
        page.tap("#info-toggle")
        page.wait_for_timeout(450)
        panel_open = page.evaluate("document.getElementById('info-panel').classList.contains('is-open')")
        page.screenshot(path=str(ROOT / f"{PREFIX}-panel.png"))
        page.tap("#info-close")
        page.wait_for_timeout(300)
        panel_closed = page.evaluate("!document.getElementById('info-panel').classList.contains('is-open')")
        context.close()
        browser.close()

    relevant = [entry for entry in console if entry["type"] in ("error", "warning")]
    print("INFO", json.dumps(info, ensure_ascii=False))
    print("LAYOUT", json.dumps(overflow, ensure_ascii=False))
    print("PANEL", panel_open, panel_closed)
    print("CONSOLE", json.dumps(relevant, ensure_ascii=False))
    print("PAGEERRORS", json.dumps(errors, ensure_ascii=False))
    ok = (
        info.get("calls", 0) > 0
        and overflow["scrollWidth"] <= overflow["viewport"] + 1
        and panel_open
        and panel_closed
        and not errors
        and not [entry for entry in relevant if entry["type"] == "error"]
    )
    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
