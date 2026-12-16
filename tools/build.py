#!/usr/bin/env python3
"""Build the standalone EVENTIDE / GARGANTUA / GARGANTUA V2.1 pages.

Each page has no network dependencies: three.js, the shader source, the sky
texture generator and the interface are inlined into one HTML file.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ESBUILD = ROOT / "tools" / "esbuild.exe"
THREE = ROOT / "vendor" / "three.module.js"
CSS = ROOT / "src" / "style.css"
INDEX = ROOT / "index.html"

TARGETS = [
    {
        "name": "V1",
        "entry": ROOT / "src" / "main.js",
        "template": ROOT / "src.html",
        "output": ROOT / "V1-Eventide.html",
        "bundle": ROOT / "tools" / "_eventide.bundle.js",
        "legacy": ROOT / "Eventide.html",
    },
    {
        "name": "V2",
        "entry": ROOT / "src" / "v2-main.js",
        "template": ROOT / "src" / "v2.html",
        "output": ROOT / "V2-Gargantua.html",
        "bundle": ROOT / "tools" / "_gargantua.bundle.js",
    },
    {
        "name": "V2.1",
        "entry": ROOT / "src" / "v2_1-main.js",
        "template": ROOT / "src" / "v2_1.html",
        "output": ROOT / "V2.1-Gargantua.html",
        "bundle": ROOT / "tools" / "_gargantua21.bundle.js",
    },
]


def fail(message: str) -> None:
    print(f"[build] ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def bundle(target: dict) -> str:
    command = [
        str(ESBUILD),
        str(target["entry"]),
        "--bundle",
        "--format=iife",
        "--target=es2020",
        "--minify",
        "--legal-comments=none",
        f"--alias:three={THREE}",
        f"--outfile={target['bundle']}",
    ]
    print(f"[build] bundling {target['name']} ...")
    result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
    if result.stdout:
        print(result.stdout.rstrip())
    if result.returncode != 0:
        if result.stderr:
            print(result.stderr.rstrip(), file=sys.stderr)
        fail(f"esbuild returned a non-zero exit code for {target['name']}")
    return target["bundle"].read_text(encoding="utf-8")


def build(target: dict) -> Path:
    for path in (ESBUILD, target["entry"], THREE, target["template"], CSS):
        if not path.exists():
            fail(f"missing required file: {path}")

    js = bundle(target)
    html = target["template"].read_text(encoding="utf-8")
    css = CSS.read_text(encoding="utf-8")

    if "/*__APP_STYLE__*/" not in html:
        fail(f"style placeholder not found in {target['template'].name}")
    if "<!-- DEV_START -->" not in html or "<!-- DEV_END -->" not in html:
        fail(f"dev script markers not found in {target['template'].name}")

    html = html.replace("/*__APP_STYLE__*/", css)

    # An IIFE is safe inside a normal script tag; escaping this sequence also
    # protects the HTML parser from shader comments in future edits.
    js = js.replace("</script", "<\\/script")
    html = re.sub(
        r"<!-- DEV_START -->.*?<!-- DEV_END -->",
        lambda _: f"<script>\n{js}\n</script>",
        html,
        flags=re.DOTALL,
    )

    target["output"].write_text(html, encoding="utf-8")
    target["bundle"].unlink(missing_ok=True)
    if target.get("legacy"):
        shutil.copyfile(target["output"], target["legacy"])

    print(f"[build] wrote {target['output'].name} ({target['output'].stat().st_size / 1024:.1f} KiB)")
    if target.get("legacy"):
        print(f"[build] wrote {target['legacy'].name} (V1 alias)")
    return target["output"]


def main() -> None:
    requested = set(sys.argv[1:])
    targets = [target for target in TARGETS if not requested or target["name"] in requested]
    if not targets:
        fail(f"unknown target(s): {', '.join(sorted(requested))}")

    outputs = {target["name"]: build(target) for target in targets}
    if "V2.1" in outputs:
        shutil.copyfile(outputs["V2.1"], INDEX)
        print(f"[build] wrote {INDEX.name} (V2.1)")
    elif "V2" in outputs:
        shutil.copyfile(outputs["V2"], INDEX)
        print(f"[build] wrote {INDEX.name} (V2)")
    print("[build] open V1-Eventide.html, V2-Gargantua.html or V2.1-Gargantua.html directly; no server required.")


if __name__ == "__main__":
    main()
