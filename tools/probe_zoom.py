#!/usr/bin/env python3
"""Capture V2.1 at low zoom values for visual diagnosis."""

from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / "V2.1-Gargantua.html"

with sync_playwright() as p:
    browser = p.chromium.launch(
        channel="msedge",
        headless=True,
        args=["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-gpu"],
    )
    page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
    page.goto(PAGE.as_uri(), wait_until="load")
    page.wait_for_function("window.__eventideReady === true", timeout=45000)
    page.wait_for_timeout(1200)
    for label, slider, size in (("10-100", 500, 10.0), ("07-100", 214, 10.0), ("05-100", 0, 10.0)):
        page.eval_on_selector(
            "#tune-disk-size",
            f"el => {{ el.value = '{size}'; el.dispatchEvent(new Event('input', {{ bubbles: true }})); }}",
        )
        if size > 14:
            page.evaluate("value => { window.__gargantua.material.uniforms.uDiskOuter.value = value; }", size)
        page.eval_on_selector(
            "#zoom",
            f"el => {{ el.value = '{slider}'; el.dispatchEvent(new Event('input', {{ bubbles: true }})); }}",
        )
        page.wait_for_timeout(700)
        page.screenshot(path=str(ROOT / f"probe-zoom-{label}.png"))
        print(label, page.evaluate("window.__eventide.info"), page.eval_on_selector("#zoom-out", "el => el.textContent"))
    browser.close()
