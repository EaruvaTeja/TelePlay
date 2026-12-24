"""Export frontend contract fixtures from the backend's Pydantic models (W3.1.1).

The fixtures are the bodies the frontend must be able to read. They are built
from the same models the routers return, so a change to a model changes the
fixture, and the drift test (backend/tests/test_contract_fixtures.py) fails
until the committed fixture is regenerated and reviewed.

All ids, tokens and device ids here are FIXTURE values. They are not secrets
and do not work against any server.

Usage (from the backend directory):
    python scripts/export_contract.py            # write fixtures
    python scripts/export_contract.py --check    # exit 1 if committed fixtures differ
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

# The app reads settings at import time. Use the same offline placeholders as
# tests/conftest.py. They are fake values, never real credentials; setdefault
# keeps any real environment in charge.
import os  # noqa: E402

os.environ.setdefault("TELEGRAM_API_ID", "12345")
os.environ.setdefault("TELEGRAM_API_HASH", "fixture-api-hash")
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "123456:FIXTURE-TOKEN")
os.environ.setdefault("TELEGRAM_STORAGE_CHANNEL_ID", "-1001234567890")
os.environ.setdefault("DATABASE_URL", "sqlite:///./data/fixture.db")
os.environ.setdefault("JWT_SECRET", "fixture-secret-" + "x" * 40)
os.environ.setdefault("AUTH_USERS", "123456789")
os.environ.setdefault("HEARTH_ALLOW_SQLITE", "1")

from app.schemas import (  # noqa: E402
    ActiveDeviceOut,
    AuthResponse,
    BatchDeleteResult,
    BotInfoResponse,
    DeviceLimitDetail,
    ErrorDetail,
    ErrorEnvelope,
    FileListResponse,
    FileResponse,
    PlaybackCountOut,
    PlaybackStartOut,
    UserResponse,
)

REPO_ROOT = BACKEND_DIR.parent
FIXTURE_DIR = REPO_ROOT / "web" / "src" / "lib" / "__tests__" / "fixtures" / "contract"

_T0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
_T1 = datetime(2026, 1, 2, 12, 0, 0, tzinfo=timezone.utc)


_FIXTURE_AUDIO = [
    {"index": 0, "label": "English", "language": "eng", "codec": "aac", "channels": 2, "default": True},
    {"index": 1, "label": "hin", "language": "hin", "codec": "ac3", "channels": 6, "default": False},
]
_FIXTURE_SUBTITLES = [
    {"id": 7, "label": "en", "language": "en", "source": "sidecar", "default": False},
]


def _file(file_id: int, **overrides: Any) -> FileResponse:
    base: dict[str, Any] = dict(
        id=file_id,
        user_id=1,
        folder_id=None,
        file_name=f"fixture-{file_id}.mp4",
        file_size=1_048_576,
        mime_type="video/mp4",
        file_type="video",
        duration=5400.0,
        width=1920,
        height=1080,
        file_id=f"FIXTURE_TG_FILE_{file_id}",
        file_unique_id=f"FIXTURE_UNIQUE_{file_id}",
        created_at=_T0,
        updated_at=_T1,
        thumbnail_url=f"/api/stream/{file_id}/thumbnail",
        last_pos=120,
        completed=False,
    )
    base.update(overrides)
    return FileResponse(**base)


def _device(device_id: str, label: str, file_id: int | None, is_self: bool) -> ActiveDeviceOut:
    return ActiveDeviceOut(
        device_id=device_id,
        label=label,
        file_id=file_id,
        role="admin",
        is_self=is_self,
    )


def build_fixtures() -> dict[str, Any]:
    """Return {fixture_name: json-ready body}. Deterministic: no clock, no randomness."""
    devices = [
        _device("FIXTURE-DEVICE-A", "Living room TV", 42, is_self=False),
        _device("FIXTURE-DEVICE-B", "Phone", 7, is_self=True),
    ]
    user = UserResponse(
        id=1,
        telegram_id=1000001,
        username="fixture_admin",
        first_name="Fixture",
        last_name=None,
        created_at=_T0,
        last_active=_T1,
        role="admin",
    )
    fixtures: dict[str, Any] = {
        "file": _file(42, audio_tracks=_FIXTURE_AUDIO, subtitles=_FIXTURE_SUBTITLES),
        "files-page": FileListResponse(
            files=[_file(42, audio_tracks=_FIXTURE_AUDIO, subtitles=_FIXTURE_SUBTITLES), _file(43, last_pos=0, completed=True)],
            total=2,
            page=1,
            per_page=24,
            sort="newest",
            next_cursor=None,
        ),
        # Kept for the backend contract; the web app no longer calls this route (W3.1.1).
        "continue-watching": FileListResponse(
            files=[_file(42, last_pos=120, completed=False)],
            total=1,
            page=1,
            per_page=24,
        ),
        "auth-response": AuthResponse(
            access_token="FIXTURE_ACCESS_TOKEN",
            refresh_token="FIXTURE_REFRESH_TOKEN_0000000000",
            token_type="bearer",
            user=user,
        ),
        "bot-info": BotInfoResponse(
            username="fixture_bot",
            name="Fixture Bot",
            server_version="1.0.0",
            login_code_ttl_minutes=5,
        ),
        "playback-start": PlaybackStartOut(
            stream_url="/api/stream/42?t=FIXTURE_STREAM_TOKEN",
            heartbeat_seconds=20,
            expires_in=43200,
        ),
        "playback-count": PlaybackCountOut(active=1, limit=2),
        "playback-active": [devices[0]],
        "playback-device-limit": {
            "detail": DeviceLimitDetail(
                code="DEVICE_LIMIT",
                message="Maximum concurrent playback devices reached",
                active=devices,
            ).model_dump(mode="json"),
        },
        "batch-delete-200": BatchDeleteResult(
            deleted=[42, 43],
            failed_telegram=[],
            failed_db=[],
            message="Deleted 2 file(s)",
            telegram_reasons={},
        ),
        "batch-delete-207": BatchDeleteResult(
            deleted=[42],
            failed_telegram=[43],
            failed_db=[],
            message="Deleted 1 file(s), 1 Telegram failure(s)",
            telegram_reasons={43: "ChatAdminRequired"},
        ),
        "error-invalid-code": ErrorEnvelope(
            detail=ErrorDetail(code="INVALID_CODE", message="Invalid or expired code"),
        ),
    }
    out: dict[str, Any] = {}
    for name, value in fixtures.items():
        if isinstance(value, list):
            out[name] = [item.model_dump(mode="json") for item in value]
        elif isinstance(value, dict):
            out[name] = value  # already JSON-ready
        else:
            out[name] = value.model_dump(mode="json")
    return out


def render(body: Any) -> str:
    return json.dumps(body, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def write(out_dir: Path = FIXTURE_DIR) -> list[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    written: list[str] = []
    for name, body in build_fixtures().items():
        (out_dir / f"{name}.json").write_text(render(body), encoding="utf-8")
        written.append(name)
    return written


def check(out_dir: Path = FIXTURE_DIR) -> list[str]:
    """Return the names whose committed file differs from the models (or is missing)."""
    stale: list[str] = []
    for name, body in build_fixtures().items():
        path = out_dir / f"{name}.json"
        if not path.exists() or path.read_text(encoding="utf-8") != render(body):
            stale.append(name)
    known = {f"{n}.json" for n in build_fixtures()}
    extra = sorted(p.name for p in out_dir.glob("*.json") if p.name not in known) if out_dir.exists() else []
    stale.extend(f"(unexpected) {name}" for name in extra)
    return stale


if __name__ == "__main__":
    if "--check" in sys.argv:
        bad = check()
        if bad:
            print("Stale or missing contract fixtures:", ", ".join(bad))
            print("Run: python scripts/export_contract.py  and review the diff.")
            sys.exit(1)
        print("Contract fixtures are up to date.")
    else:
        names = write()
        print(f"Wrote {len(names)} fixtures to {FIXTURE_DIR}")
