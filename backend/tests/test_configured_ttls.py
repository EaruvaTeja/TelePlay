"""U1.1.4 — login-code lifetimes and the sync batch size come from config (bug B-12).

Before this task, LOGIN_CODE_TTL_MINUTES and WEB_LINK_CODE_TTL_MINUTES were validated but never
read (the bot hard-coded 5 and 2 minutes), and SYNC_BATCH_SIZE was validated but never read
(the sync lookup hard-coded 100). Every validated setting must now take effect.

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.4-01 to T-U1.1.4-05.
"""

import asyncio
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app import database
from app.models import Base, File, FamilyMember, LoginCode, User

FAMILY_TG_ID = 777000111
APP_DIR = Path(__file__).resolve().parents[1] / "app"


class _Msg:
    def __init__(self, text: str, sender: int = FAMILY_TG_ID):
        self.from_user = SimpleNamespace(id=sender, username="family", first_name="Family", last_name=None)
        self.text = text
        self.command = text.split()
        self.replies: list[str] = []
        self.id = 1
        self.video = self.audio = self.document = self.photo = None

    async def reply(self, text, **kwargs):
        self.replies.append(text)
        return self

    async def edit(self, text, **kwargs):
        self.replies.append(text)
        return self


@pytest.fixture
def bot_env(monkeypatch, tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'ttl.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def seed():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(FamilyMember(telegram_id=FAMILY_TG_ID, is_owner=True, active=True))
            db.add(User(telegram_id=FAMILY_TG_ID, role="admin", auth_version=0))
            await db.commit()

    asyncio.run(seed())

    import app.bot as bot

    monkeypatch.setattr(bot, "async_session", sessions)
    monkeypatch.setattr(database, "async_session", sessions)
    try:
        yield bot, sessions
    finally:
        asyncio.run(engine.dispose())


def _minutes_left(expires_at: datetime) -> float:
    return (expires_at - datetime.now(timezone.utc).replace(tzinfo=None)).total_seconds() / 60


async def _latest_code(sessions) -> LoginCode:
    async with sessions() as db:
        rows = (await db.execute(select(LoginCode).order_by(LoginCode.id.desc()))).scalars().all()
        return rows[0]


# ─── T-U1.1.4-01 ─────────────────────────────────────────────────────────────

def test_t_u1_1_4_01_family_login_code_uses_configured_lifetime(bot_env, monkeypatch):
    bot, sessions = bot_env
    monkeypatch.setattr(bot.settings, "login_code_ttl_minutes", 7)

    msg = _Msg("/login")
    asyncio.run(bot.login_command(None, msg))

    code = asyncio.run(_latest_code(sessions))
    assert 6.9 < _minutes_left(code.expires_at) <= 7.0
    assert any("Expires in 7 minutes" in r for r in msg.replies)


# ─── T-U1.1.4-02 ─────────────────────────────────────────────────────────────

def test_t_u1_1_4_02_web_link_code_uses_configured_lifetime(bot_env, monkeypatch):
    bot, sessions = bot_env
    monkeypatch.setattr(bot.settings, "web_link_code_ttl_minutes", 3)

    asyncio.run(bot.get_web_app_button(FAMILY_TG_ID, target=_Msg("/web")))

    code = asyncio.run(_latest_code(sessions))
    assert 2.9 < _minutes_left(code.expires_at) <= 3.0


# ─── T-U1.1.4-03 ─────────────────────────────────────────────────────────────

def test_t_u1_1_4_03_help_text_states_the_configured_family_code_lifetime(bot_env, monkeypatch):
    bot, _sessions = bot_env
    monkeypatch.setattr(bot.settings, "login_code_ttl_minutes", 7)

    msg = _Msg("/help")
    asyncio.run(bot.help_command(None, msg))

    text = msg.replies[0]
    assert "valid 7 minutes" in text
    assert "5 minutes" not in text


# ─── T-U1.1.4-04 ─────────────────────────────────────────────────────────────

def test_t_u1_1_4_04_sync_lookup_batches_use_configured_size(bot_env, monkeypatch):
    bot, sessions = bot_env
    monkeypatch.setattr(bot.settings, "sync_batch_size", 10)

    async def seed_files():
        async with sessions() as db:
            user = (await db.execute(select(User))).scalars().one()
            for n in range(1, 26):
                db.add(
                    File(
                        user_id=user.id,
                        file_id=f"fid-{n}",
                        file_unique_id=f"uid-{n}",
                        channel_message_id=n,
                        file_name=f"file-{n}.mkv",
                        file_size=1000,
                        file_type="video",
                    )
                )
            await db.commit()

    asyncio.run(seed_files())

    sizes: list[int] = []

    async def fake_get_messages(channel, message_ids):
        sizes.append(len(message_ids))
        # Every message is still alive, so the dry run deletes nothing.
        return [SimpleNamespace(id=mid, empty=False) for mid in message_ids]

    monkeypatch.setattr(bot, "tg_client", SimpleNamespace(get_messages=fake_get_messages))

    assert asyncio.run(bot.sync_with_channel(confirm=False)) == 0
    assert sizes == [10, 10, 5]


# ─── T-U1.1.4-05 ─────────────────────────────────────────────────────────────

@pytest.mark.parametrize("setting", ["login_code_ttl_minutes", "web_link_code_ttl_minutes", "sync_batch_size"])
def test_t_u1_1_4_05_validated_settings_are_read_by_app_code(setting):
    """Guard against a validated-but-unused setting coming back (acceptance: none remain)."""
    sources = "\n".join(
        p.read_text(encoding="utf-8") for p in APP_DIR.rglob("*.py") if p.name != "config.py"
    )
    assert re.search(rf"\b{setting}\b", sources), f"{setting} is validated but no app code reads it"
