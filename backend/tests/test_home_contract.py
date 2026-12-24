"""U2.8.1 — backend contract tests for the Home page endpoints.

Covers listing, file metadata, watch state (progress, continue watching, counts) and delete.
Real routes over HTTP (FastAPI TestClient) against a real SQLite database. Only two things
are replaced: the caller (get_current_user) and the Telegram delete helper, so a test can
choose success or failure. No Telegram, no Neon.
"""
from datetime import datetime
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.auth import get_current_user
from app.database import get_db
from app.main import app
from app.models import Base, File, User, WatchProgress

FAMILY = User(id=1, telegram_id=1, username="a", first_name="A", role="admin")
GUEST = User(id=3, telegram_id=-3, username="g", first_name="G", role="guest")


def _file(i: int, name: str | None = None, file_type: str = "video") -> File:
    return File(
        id=i,
        user_id=1,
        file_id=f"tg-{i}",
        file_unique_id=f"u-{i}",
        channel_message_id=1000 + i,
        file_name=name or f"clip{i}.mp4",
        file_size=100,
        file_type=file_type,
        created_at=datetime(2026, 1, i),
    )


@pytest.fixture
def env(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'home.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    import asyncio

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add_all([
                User(id=1, telegram_id=1, username="a", first_name="A", role="admin"),
                User(id=2, telegram_id=2, username="b", first_name="B", role="admin"),
                User(id=3, telegram_id=-3, username="g", first_name="G", role="guest"),
            ])
            db.add_all([
                _file(1), _file(2), _file(3), _file(4),
                _file(5, "song.mp3", "audio"),
            ])
            await db.flush()
            db.add_all([
                WatchProgress(user_id=1, file_id=1, position=100, duration=100, completed=True),
                WatchProgress(user_id=1, file_id=2, position=50, duration=200, completed=False),
            ])
            await db.commit()

    asyncio.run(setup())

    async def override_db():
        async with sessions() as session:
            yield session

    state = {"caller": FAMILY}

    async def caller():
        return state["caller"]

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = caller
    try:
        yield TestClient(app), state
    finally:
        app.dependency_overrides.clear()
        asyncio.run(engine.dispose())


# ── listing ───────────────────────────────────────────────────────────────────

def test_list_returns_the_page_shape_and_default_sort(env):
    client, _ = env
    body = client.get("/api/files").json()
    assert set(body) >= {"files", "total", "page", "per_page", "sort", "next_cursor"}
    assert body["total"] == 5
    assert body["sort"] == "newest"
    ids = [f["id"] for f in body["files"]]
    assert ids == [5, 4, 3, 2, 1]  # newest first


def test_list_pages_with_limit_and_cursor_without_duplicates(env):
    client, _ = env
    first = client.get("/api/files", params={"limit": 2}).json()
    assert [f["id"] for f in first["files"]] == [5, 4]
    assert first["next_cursor"]
    second = client.get("/api/files", params={"limit": 2, "cursor": first["next_cursor"]}).json()
    assert [f["id"] for f in second["files"]] == [3, 2]
    seen = [f["id"] for f in first["files"] + second["files"]]
    assert len(seen) == len(set(seen))


def test_list_filters_by_watch_value_for_the_caller(env):
    client, _ = env
    watched = client.get("/api/files", params={"watch": "watched"}).json()
    assert [f["id"] for f in watched["files"]] == [1]
    in_progress = client.get("/api/files", params={"watch": "in_progress"}).json()
    assert [f["id"] for f in in_progress["files"]] == [2]
    unwatched = client.get("/api/files", params={"watch": "unwatched"}).json()
    assert {f["id"] for f in unwatched["files"]} == {3, 4, 5}


def test_list_search_and_type_filters(env):
    client, _ = env
    by_name = client.get("/api/files", params={"search": "song"}).json()
    assert [f["id"] for f in by_name["files"]] == [5]
    audio = client.get("/api/files", params={"file_type": "audio"}).json()
    assert [f["id"] for f in audio["files"]] == [5]


def test_list_rejects_bad_parameters(env):
    client, _ = env
    assert client.get("/api/files", params={"watch": "nope"}).status_code == 422
    assert client.get("/api/files", params={"sort": "random"}).status_code == 422
    assert client.get("/api/files", params={"limit": 101}).status_code == 422
    assert client.get("/api/files", params={"limit": 0}).status_code == 422


def test_list_requires_a_token(env):
    client, _ = env
    app.dependency_overrides.pop(get_current_user, None)
    assert client.get("/api/files").status_code == 401


def test_guest_can_read_the_library(env):
    client, state = env
    state["caller"] = GUEST
    assert client.get("/api/files").status_code == 200


# ── metadata ──────────────────────────────────────────────────────────────────

def test_metadata_for_one_file_includes_the_callers_progress(env):
    client, _ = env
    body = client.get("/api/files/1").json()
    assert body["id"] == 1
    assert body["file_name"] == "clip1.mp4"
    assert body["completed"] is True
    assert body["last_pos"] == 100
    assert isinstance(body["audio_tracks"], list)
    assert isinstance(body["subtitles"], list)


def test_metadata_unknown_file_is_404(env):
    client, _ = env
    assert client.get("/api/files/999").status_code == 404


# ── watch state ───────────────────────────────────────────────────────────────

def test_progress_is_saved_and_read_back(env):
    client, _ = env
    saved = client.post("/api/files/3/progress", json={"position": 30, "duration": 120}).json()
    assert saved["position"] == 30
    assert saved["completed"] is False
    read = client.get("/api/files/3/progress").json()
    assert read["position"] == 30


def test_progress_completed_is_derived_and_not_taken_from_the_client(env):
    client, _ = env
    body = client.post(
        "/api/files/3/progress", json={"position": 10, "duration": 100, "completed": True}
    ).json()
    assert body["completed"] is False  # the client cannot mark a file watched
    done = client.post("/api/files/3/progress", json={"position": 96, "duration": 100}).json()
    assert done["completed"] is True  # 95 % rule on the server


def test_put_progress_is_accepted_for_older_clients(env):
    client, _ = env
    assert client.put("/api/files/4/progress", json={"position": 5, "duration": 50}).status_code == 200


def test_progress_rejects_negative_position(env):
    client, _ = env
    assert client.post("/api/files/3/progress", json={"position": -1}).status_code == 422


def test_continue_watching_lists_in_progress_files_only(env):
    client, _ = env
    body = client.get("/api/files/continue-watching").json()
    assert [f["id"] for f in body["files"]] == [2]


def test_counts_match_the_list_totals(env):
    client, _ = env
    counts = client.get("/api/files/counts").json()
    assert counts == {"all": 5, "unwatched": 3, "in_progress": 1, "watched": 1}
    for watch in ("all", "unwatched", "in_progress", "watched"):
        total = client.get("/api/files", params={"watch": watch}).json()["total"]
        assert total == counts[watch]


# ── delete ────────────────────────────────────────────────────────────────────

def test_single_delete_removes_the_file_when_telegram_confirms(env):
    client, _ = env
    with patch("app.routers.files._confirm_telegram_delete_reason", AsyncMock(return_value=None)):
        response = client.delete("/api/files/4")
    assert response.status_code == 200
    assert response.json() == {"message": "File deleted successfully"}
    assert client.get("/api/files/4").status_code == 404


def test_single_delete_keeps_the_row_when_telegram_fails(env):
    client, _ = env
    failing = AsyncMock(return_value="channel unavailable")
    with patch("app.routers.files._confirm_telegram_delete_reason", failing):
        response = client.delete("/api/files/4")
    assert response.status_code == 502
    assert response.json()["detail"]["code"] == "TELEGRAM_DELETE_FAILED"
    assert client.get("/api/files/4").status_code == 200  # nothing was removed


def test_single_delete_unknown_file_is_404(env):
    client, _ = env
    assert client.delete("/api/files/999").status_code == 404


def test_batch_delete_reports_partial_failure_with_207(env):
    client, _ = env

    async def telegram(message_ids):
        # Message 1003 (file 3) fails in the channel; the others succeed.
        return None if 1003 not in message_ids else "channel refused"

    with patch("app.routers.files._confirm_telegram_delete_reason", telegram):
        response = client.post("/api/files/batch-delete", json={"ids": [3, 4]})
    assert response.status_code == 207
    body = response.json()
    assert body["deleted"] == [4]
    assert body["failed_telegram"] == [3]
    assert "3" in {str(k) for k in body["telegram_reasons"]}
    assert client.get("/api/files/3").status_code == 200  # kept for retry
    assert client.get("/api/files/4").status_code == 404


def test_batch_delete_all_succeed_is_200(env):
    client, _ = env
    with patch("app.routers.files._confirm_telegram_delete_reason", AsyncMock(return_value=None)):
        response = client.post("/api/files/batch-delete", json={"ids": [4, 5]})
    assert response.status_code == 200
    assert sorted(response.json()["deleted"]) == [4, 5]


def test_batch_delete_rejects_empty_and_oversized_requests(env):
    client, _ = env
    assert client.post("/api/files/batch-delete", json={"ids": []}).status_code == 422
    assert client.post("/api/files/batch-delete", json={"ids": [0]}).status_code == 422


def test_guest_cannot_delete(env):
    client, state = env
    state["caller"] = GUEST
    response = client.delete("/api/files/4")
    assert response.status_code == 403
    assert "ADMIN_REQUIRED" in response.text
