#!/usr/bin/env python3
"""
Generate the copy and element inventories for the three v2 designs.

Run from anywhere:   python3 docs/frontend/v2-spec/generate_inventory.py

Reads  design/hearth-login-v2.html, design/hearth-home-v2.html, design/hearth-mediaplayer-v2.html
Writes docs/frontend/v2-spec/inventory-<screen>.txt  (elements with id/role/aria/data attributes,
                                                       and every visible text node)
       docs/frontend/v2-spec/copy-<screen>.txt       (visible text nodes plus human-readable string
                                                       literals from the design's inline script)

The copy files are the input for the copy test (W5.7.1, W6.5.1, W7.6.1). Some entries are
design-only (preview tools, palette labels, demo titles). The copy test must skip the entries
listed in docs/frontend/V2_DESIGN_SPEC.md as design-only.
"""
import pathlib
import re
import sys
from html.parser import HTMLParser

ROOT = pathlib.Path(__file__).resolve().parents[3]
OUT = pathlib.Path(__file__).resolve().parent
SCREENS = {
    "login": "hearth-login-v2.html",
    "home": "hearth-home-v2.html",
    "player": "hearth-mediaplayer-v2.html",
}
KEEP_ATTRS = {
    "id", "class", "role", "aria-label", "aria-checked", "aria-pressed", "aria-hidden",
    "data-role", "data-theme", "data-key", "data-action", "data-mode", "data-nav", "type",
    "placeholder", "hidden", "tabindex",
}
SKIP_TAGS = {"script", "style", "template", "noscript"}


class Collector(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.elements = []
        self.texts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in SKIP_TAGS:
            self.skip += 1
            return
        if self.skip:
            return
        a = {k: (v or "") for k, v in attrs}
        keep = {k: v for k, v in a.items() if k in KEEP_ATTRS}
        if any(k in keep for k in ("id", "role", "aria-label", "data-key", "data-action", "data-mode", "data-nav")):
            self.elements.append((tag, keep))

    def handle_endtag(self, tag):
        if tag in SKIP_TAGS and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if self.skip:
            return
        t = " ".join(data.split())
        if t:
            self.texts.append(t)


def script_strings(html: str) -> list[str]:
    scripts = "\n".join(re.findall(r"<script[^>]*>(.*?)</script>", html, flags=re.S))
    found = []
    for a, b in re.findall(r"'((?:[^'\\\n]|\\.){6,200})'|\"((?:[^\"\\\n]|\\.){6,200})\"", scripts):
        s = a or b
        if "${" in s or "<" in s or "=" in s or "{" in s:
            continue
        if not re.search(r"[A-Za-z]{2}.* ", s):      # needs at least one space and letters
            continue
        if s not in found:
            found.append(s)
    return found


def main() -> int:
    for name, file in SCREENS.items():
        path = ROOT / "design" / file
        if not path.exists():
            print(f"missing: {path}", file=sys.stderr)
            return 1
        html = path.read_text(encoding="utf-8")
        html_nc = re.sub(r"<!--.*?-->", "", html, flags=re.S)
        c = Collector()
        c.feed(html_nc)

        inv = [f"# Element and text inventory: {file}", ""]
        inv.append(f"## Elements with id, role, aria-label or data-key/action/mode/nav ({len(c.elements)})")
        for tag, attrs in c.elements:
            shown = " ".join(f'{k}="{v[:80]}"' for k, v in attrs.items())
            inv.append(f"- <{tag}> {shown}")
        inv.append("")
        inv.append(f"## Visible text nodes ({len(c.texts)}, document order)")
        inv += [f"- {t[:220]}" for t in c.texts]
        (OUT / f"inventory-{name}.txt").write_text("\n".join(inv) + "\n", encoding="utf-8")

        copy = [f"# Copy: {file} (text nodes, then script strings; see V2_DESIGN_SPEC.md for design-only entries)", ""]
        copy.append("## Visible text")
        seen = set()
        for t in c.texts:
            if t not in seen:
                seen.add(t)
                copy.append(t)
        copy.append("")
        copy.append("## Script strings (human-readable only)")
        copy += script_strings(html)
        (OUT / f"copy-{name}.txt").write_text("\n".join(copy) + "\n", encoding="utf-8")
        print(f"{name}: {len(c.elements)} elements, {len(c.texts)} text nodes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
