"""Filename sanitising for Telegram uploads.

Stored `files.file_name` values pass through `sanitize_upload_name`. Anything
that matches a file by name (subtitle linking, W3.3.4) must apply the same
function first, or names containing characters such as ':' will never match.
"""

import re


def sanitize_upload_name(name: str) -> str:
    """Remove or replace characters that are problematic in filenames."""
    if not name:
        return "unnamed_file"
    name = name.replace("\x00", "").replace("/", "_").replace("\\", "_")
    name = re.sub(r'[<>:"|?*\x00-\x1f]', "_", name)
    name = name.strip(". ")
    if len(name) > 255:
        if "." in name:
            ext = name.rsplit(".", 1)[-1][:10]
            name = name[: 255 - len(ext) - 1] + "." + ext
        else:
            name = name[:255]
    return name if name else "unnamed_file"
