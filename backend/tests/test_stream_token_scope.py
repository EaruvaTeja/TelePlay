"""U1.1.8 — stream tokens are bound to one file and expire.

  * A stream token issued for file A is rejected on file B (GET and HEAD), before any byte or
    database lookup.
  * A stream token past its `exp` is rejected, GET and HEAD. A control token with a future `exp`
    and the same claims is accepted, so the rejection is caused by expiry alone.
  * Access tokens are not accepted as stream tokens (token kind check).

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.8-01 (file binding), T-U1.1.8-02 (expiry).
"""

import time

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app.auth as auth_module
from app.auth import TOKEN_TYPE_STREAM, create_access_token, create_stream_token, verify_stream_token
from app.main import app

FILE_A = 101
FILE_B = 202
DEVICE = "device-stream-scope-01"
ADMIN_UID = 1


def _stream_claims(file_id: int, exp: int) -> dict:
    now = int(time.time())
    return {
        "typ": TOKEN_TYPE_STREAM,
        "fid": file_id,
        "did": DEVICE,
        "role": "admin",
        "lbl": "Test",
        "iat": now,
        "exp": exp,
        "uid": ADMIN_UID,
        "ver": 0,
    }


@pytest.fixture
def client():
    return TestClient(app)


def test_t_u1_1_8_01_token_for_file_a_is_rejected_on_file_b(client):
    token = create_stream_token(FILE_A, DEVICE, "admin", "Test", uid=ADMIN_UID, ver=0)

    # Control: the token is valid for its own file.
    assert verify_stream_token(token, FILE_A)["fid"] == FILE_A

    for method in (client.get, client.head):
        response = method(f"/api/stream/{FILE_B}", params={"t": token})
        assert response.status_code == 401, response.status_code
        if response.request.method == "GET":
            assert response.json()["detail"]["code"] == "STREAM_TOKEN_INVALID"


def test_t_u1_1_8_02_expired_stream_token_is_rejected(client):
    past = int(time.time()) - 60
    expired = auth_module._encode(_stream_claims(FILE_A, exp=past))

    with pytest.raises(HTTPException) as info:
        verify_stream_token(expired, FILE_A)
    assert info.value.status_code == 401

    for method in (client.get, client.head):
        response = method(f"/api/stream/{FILE_A}", params={"t": expired})
        assert response.status_code == 401, response.status_code


def test_t_u1_1_8_02_control_same_claims_with_future_exp_is_accepted():
    """Proves the rejection above is caused by expiry and nothing else."""
    future = int(time.time()) + 600
    valid = auth_module._encode(_stream_claims(FILE_A, exp=future))
    assert verify_stream_token(valid, FILE_A)["fid"] == FILE_A


def test_access_token_is_not_a_stream_token(client):
    access = create_access_token(ADMIN_UID, role="admin", version=0)
    response = client.get(f"/api/stream/{FILE_A}", params={"t": access})
    assert response.status_code == 401
