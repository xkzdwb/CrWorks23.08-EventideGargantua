#!/usr/bin/env python3
"""Headless Edge smoke test and screenshot capture for EVENTIDE."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = ROOT / (sys.argv[1] if len(sys.argv) > 1 else "Eventide.html")
PREFIX = "preview-v21" if "V2.1" in PAGE.name else "preview-v2" if "V2" in PAGE.name else "preview"
IS_V2 = "V2" in PAGE.name
IS_V21 = "V2.1" in PAGE.name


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
            args=[
                "--enable-unsafe-swiftshader",
                "--ignore-gpu-blocklist",
                "--enable-gpu",
            ],
        )
        page = browser.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=1)
        page.on("console", lambda msg: console.append({"type": msg.type, "text": msg.text}))
        page.on("pageerror", lambda exc: errors.append(str(exc)))

        page.goto(PAGE.as_uri(), wait_until="load")
        try:
            page.wait_for_function("window.__eventideReady === true", timeout=45000)
        except Exception as exc:
            print("page did not become ready:", exc, file=sys.stderr)
            page.screenshot(path=str(ROOT / f"{PREFIX}-failure.png"))
            print(json.dumps({"console": console, "errors": errors}, ensure_ascii=False, indent=2))
            browser.close()
            return 1

        page.wait_for_timeout(2200)
        info = page.evaluate("window.__eventide.info")
        print("INFO", json.dumps(info, ensure_ascii=False))

        fps = page.evaluate(
            """() => new Promise((resolve) => {
                let frames = 0;
                const start = performance.now();
                function tick(now) {
                    frames++;
                    if (now - start >= 1200) resolve(frames * 1000 / (now - start));
                    else requestAnimationFrame(tick);
                }
                requestAnimationFrame(tick);
            })"""
        )
        print(f"FPS {fps:.1f}")

        page.screenshot(path=str(ROOT / f"{PREFIX}.png"))

        # Orbit drag must change the camera without throwing.
        before = page.evaluate("window.__eventide.camera.position.toArray()")
        page.mouse.move(900, 400)
        page.mouse.down()
        page.mouse.move(1010, 430, steps=12)
        page.mouse.up()
        page.wait_for_timeout(500)
        after = page.evaluate("window.__eventide.camera.position.toArray()")
        moved = sum(abs(a - b) for a, b in zip(before, after))
        print(f"CAMERA_DRAG_DELTA {moved:.4f}")

        # Wheel zoom changes the lens, not the orbit radius.
        wheel_before = page.evaluate("window.__eventide.camera.fov")
        page.mouse.move(900, 420)
        page.mouse.wheel(0, -320)
        page.wait_for_timeout(700)
        wheel_after = page.evaluate("window.__eventide.camera.fov")
        print(f"WHEEL_FOV {wheel_before:.3f} -> {wheel_after:.3f}")

        # Edge-on preset + screenshot.
        page.click('[data-view="edge"]')
        page.wait_for_timeout(2100)
        page.screenshot(path=str(ROOT / f"{PREFIX}-edge.png"))

        # Polar preset + screenshot.
        page.click('[data-view="polar"]')
        page.wait_for_timeout(2100)
        page.screenshot(path=str(ROOT / f"{PREFIX}-polar.png"))

        # Physics panel.
        page.click("#info-toggle")
        page.wait_for_timeout(500)
        panel_open = page.evaluate("document.getElementById('info-panel').classList.contains('is-open')")
        page.screenshot(path=str(ROOT / f"{PREFIX}-physics.png"))
        page.keyboard.press("Escape")
        page.wait_for_timeout(350)
        panel_closed = page.evaluate("!document.getElementById('info-panel').classList.contains('is-open')")

        # Pause state and keyboard preset.
        page.click("#play")
        paused = page.evaluate("window.__eventide.state.paused")
        page.keyboard.press("2")
        page.wait_for_timeout(1900)
        view = page.evaluate("window.__eventide.state.activeView")

        print("PANEL", panel_open, panel_closed)
        print("PAUSED", paused)
        print("KEYBOARD_VIEW", view)

        tune_open = tune_value = None
        size_value = None
        if IS_V2:
            page.click("#tune-toggle")
            page.wait_for_timeout(350)
            tune_open = page.evaluate("document.getElementById('tune-panel').classList.contains('is-open')")
            page.eval_on_selector(
                "#tune-bloom-strength",
                "el => { el.value = '0.8'; el.dispatchEvent(new Event('input', { bubbles: true })); }",
            )
            tune_value = page.evaluate("document.getElementById('tune-bloom-strength-out').textContent")
            if IS_V21:
                page.eval_on_selector(
                    "#tune-disk-size",
                    "el => { el.value = '10.5'; el.dispatchEvent(new Event('input', { bubbles: true })); }",
                )
                size_value = page.evaluate("document.getElementById('tune-disk-size-out').textContent")
            page.screenshot(path=str(ROOT / f"{PREFIX}-tune.png"))
            page.click("#tune-close")
            print("TUNE", tune_open, tune_value)
            if IS_V21:
                print("DISK_SIZE", size_value)

        browser.close()

    relevant = [entry for entry in console if entry["type"] in ("error", "warning")]
    print("CONSOLE", json.dumps(relevant, ensure_ascii=False, indent=2))
    print("PAGEERRORS", json.dumps(errors, ensure_ascii=False, indent=2))

    ok = (
        info.get("calls", 0) > 0
        and moved > 0.01
        and wheel_after < wheel_before
        and panel_open
        and panel_closed
        and paused
        and view == "edge"
        and (not IS_V2 or (tune_open and tune_value == "0.80"))
        and (not IS_V21 or size_value == "10.50")
        and not errors
        and not [entry for entry in relevant if entry["type"] == "error"]
    )
    print("RESULT", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
