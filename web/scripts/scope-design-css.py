#!/usr/bin/env python3
"""Generates a scoped stylesheet from a design file's <style> block (E2/E3 tooling).

Usage: scope-design-css.py <design.html> <scope-class> <keyframe-prefix> <out.css>

Every selector is prefixed with the scope class. :root, body map to the scope. html rules are
dropped (the design's responsive rem scale is applied in JavaScript by the screen). Keyframes
are renamed with the prefix and their uses in animation declarations follow.
"""
import re
import sys

src_path, scope, kprefix, out_path = sys.argv[1:5]
s = open(src_path, encoding="utf-8").read()
css = s[s.index("<style>") + 7 : s.index("</style>")]
css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
KEYFRAMES = set(re.findall(r"@keyframes\s+([A-Za-z0-9_-]+)", css))


def scope_selector(sel):
    sel = sel.strip()
    if sel in (":root", "body"):
        return scope
    if sel == "html":
        return None
    # a selector that starts with :root (for example :root[data-theme="dark"]) keeps :root first;
    # the scope goes after it, so the rule applies to the scope element below the theme attribute
    m = re.match(r"(:root(?:\[[^\]]*\])?)(.*)$", sel)
    if m:
        # :root[...] then the scope, then whatever followed :root in the design selector
        return f"{m.group(1)} {scope}{m.group(2)}"
    return f"{scope} {sel}"


def decls_of(body):
    # split on ";" only outside quotes and parentheses (data URIs contain ";")
    parts, cur, quote, depth = [], [], None, 0
    for ch in body:
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif ch == ";" and depth == 0:
            parts.append("".join(cur))
            cur = []
            continue
        cur.append(ch)
    parts.append("".join(cur))
    return [d.strip() for d in parts if d.strip()]


def fix_anim(d):
    return re.sub(
        r"\b[A-Za-z][A-Za-z0-9_-]*\b",
        lambda m: (kprefix + m.group(0)) if m.group(0) in KEYFRAMES else m.group(0),
        d,
    )


def parse(text):
    out, i, n = [], 0, len(text)
    while i < n:
        while i < n and text[i] in " \t\r\n":
            i += 1
        if i >= n:
            break
        if text[i] == "}":
            i += 1
            continue
        j = i
        while j < n and text[j] not in "{;}":
            j += 1
        head = text[i:j].strip()
        if j < n and text[j] == ";":
            i = j + 1
            continue
        if j >= n or text[j] == "}":
            i = j + 1
            continue
        depth, m = 1, j + 1
        while m < n and depth > 0:
            if text[m] == "{":
                depth += 1
            elif text[m] == "}":
                depth -= 1
            m += 1
        out.append((head, text[j + 1 : m - 1]))
        i = m
    return out


def emit(rules, indent=""):
    lines = []
    for head, body in rules:
        if head.startswith("@property"):
            # registered custom properties are global; scoping them would make invalid CSS
            lines.append(f"{indent}{head} {{{body}}}")
        elif head.startswith("@keyframes"):
            name = head.split()[1]
            lines.append(f"{indent}@keyframes {kprefix}{name} {{{body}}}")
        elif head.startswith("@media") or head.startswith("@supports"):
            lines.append(f"{indent}{head} {{")
            lines.append(emit(parse(body), indent + "  "))
            lines.append(f"{indent}}}")
        else:
            scoped = [scope_selector(x) for x in head.split(",") if x.strip()]
            scoped = [x for x in scoped if x]
            ds = [fix_anim(d) for d in decls_of(body)]
            if not scoped or not ds:
                continue
            lines.append(f"{indent}{', '.join(scoped)} {{")
            lines.extend(f"{indent}  {d};" for d in ds)
            lines.append(f"{indent}}}")
    return "\n".join(l for l in lines if l.strip())


header = (
    f"/* Generated from {src_path.split('/')[-1]} by web/scripts/scope-design-css.py.\n"
    f"   Every selector is scoped under {scope}. Do not edit by hand: regenerate from the design. */\n"
)
open(out_path, "w", encoding="utf-8").write(header + emit(parse(css)) + "\n")
print("wrote", out_path, "keyframes:", sorted(KEYFRAMES))
