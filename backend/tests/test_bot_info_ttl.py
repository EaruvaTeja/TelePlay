"""U1.2.1 — the sign-in screen states the real family-code lifetime (K-20).

GET /api/auth/bot/info carries `login_code_ttl_minutes` from `LOGIN_CODE_TTL_MINUTES`, so the
hint on the sign-in screen cannot drift from the server. Public and cached like the rest of the
endpoint.

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.2.1-02.
"""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import telegram
from app.config import reset_settings_cache
from app.main import app
from app.routers import auth as auth_router


class _FakeBot:
    async def get_me(self):
        return SimpleNamespace(username="hearth_test_bot", first_name="Hearth", last_name=None)


@pytest.fixture
def bot_info(monkeypatch):
    monkeypatch.setattr(telegram, "tg_client", _FakeBot(), raising=False)
    monkeypatch.setattr(auth_router, "_bot_cache", None)
    monkeypatch.setenv("LOGIN_CODE_TTL_MINUTES", "9")
    reset_settings_cache()
    try:
        yield TestClient(app)
    finally:
        monkeypatch.undo()
        monkeypatch.setattr(auth_router, "_bot_cache", None)
        reset_settings_cache()


def test_t_u1_2_1_02_bot_info_states_the_configured_code_lifetime(bot_info):
    response = bot_info.get("/api/auth/bot/info")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["username"] == "hearth_test_bot"
    assert body["login_code_ttl_minutes"] == 9
