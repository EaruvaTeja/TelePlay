"""CORS settings: exact origins in CORS_ORIGINS, plus an optional anchored regex for preview origins.

The regex is what lets every <branch>.teleplay.pages.dev preview work without a VPS edit.
"""
import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings

PREVIEW_REGEX = "^https://([a-z0-9-]+[.])?teleplay[.]pages[.]dev$"


def _settings(monkeypatch, **env) -> Settings:
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    return Settings()


def test_wildcard_in_cors_origins_is_rejected(monkeypatch):
    with pytest.raises(ValidationError, match="wildcards"):
        _settings(monkeypatch, CORS_ORIGINS="https://teleplay.pages.dev,https://*.teleplay.pages.dev")


def test_plain_star_in_cors_origins_is_rejected(monkeypatch):
    with pytest.raises(ValidationError):
        _settings(monkeypatch, CORS_ORIGINS="*")


def test_regex_is_off_by_default(monkeypatch):
    monkeypatch.delenv("CORS_ORIGIN_REGEX", raising=False)
    assert Settings().cors_origin_regex is None


@pytest.mark.parametrize("bad", [
    "^http://([a-z0-9-]+[.])?teleplay[.]pages[.]dev$",   # not https
    "^https://([a-z0-9-]+[.])?teleplay[.]pages[.]dev",   # not anchored at end
    "^https://([a-z0-9-]+[.])?teleplay[.]pages[.]dev$)(", # invalid regex
])
def test_bad_regex_is_rejected(monkeypatch, bad):
    with pytest.raises(ValidationError):
        _settings(monkeypatch, CORS_ORIGIN_REGEX=bad)


def test_good_regex_is_kept(monkeypatch):
    assert _settings(monkeypatch, CORS_ORIGIN_REGEX=PREVIEW_REGEX).cors_origin_regex == PREVIEW_REGEX


def _app(origins: list[str], regex: str | None) -> TestClient:
    app = FastAPI()
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_origin_regex=regex,
                       allow_credentials=True, allow_methods=["POST"], allow_headers=["Content-Type"])

    @app.post("/x")
    def x():
        return {}

    return TestClient(app)


def _allowed(client: TestClient, origin: str) -> str | None:
    r = client.options("/x", headers={"Origin": origin, "Access-Control-Request-Method": "POST",
                                      "Access-Control-Request-Headers": "content-type"})
    return r.headers.get("access-control-allow-origin")


@pytest.mark.parametrize("origin", [
    "https://teleplay.pages.dev",                       # existing production origin
    "https://frontend-production.teleplay.pages.dev",   # existing branch alias
    "https://w3-audio-subtitles.teleplay.pages.dev",    # a new branch preview
    "https://a1b2c3d4.teleplay.pages.dev",              # a deployment hash
])
def test_preview_origins_are_allowed(origin):
    client = _app(["https://teleplay.pages.dev", "https://frontend-production.teleplay.pages.dev"], PREVIEW_REGEX)
    assert _allowed(client, origin) == origin


@pytest.mark.parametrize("origin", [
    "http://w3-audio-subtitles.teleplay.pages.dev",     # not https
    "https://teleplay.pages.dev.evil.example",          # suffix attack
    "https://evilteleplay.pages.dev",                   # no dot before teleplay
    "https://a.b.teleplay.pages.dev",                   # two levels deep
    "https://evil.example/teleplay.pages.dev",          # path tricks
])
def test_look_alike_origins_are_rejected(origin):
    client = _app(["https://teleplay.pages.dev"], PREVIEW_REGEX)
    assert _allowed(client, origin) is None
