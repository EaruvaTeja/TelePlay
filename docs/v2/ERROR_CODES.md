# Error codes (auth surface)

Status: documented in U1.1.5. Source of truth in code: `backend/app/errors.py`. Checked by `backend/tests/test_auth_error_contract.py` and `web/src/lib/__tests__/contract.test.ts`.

## Shape

Every error on the auth surface returns:

```json
{ "detail": { "code": "STABLE_CODE", "message": "Text the user sees" } }
```

- `code` is the contract. The client maps on it. Changing a code is a breaking change. Add codes; do not rename them.
- `message` is shown to the user as is. Wording may change, but the code must not.
- Some codes add fields: `RATE_LIMITED` adds `retry_after_seconds` (also sent as `Retry-After`); `DEVICE_LIMIT` (playback, 409) adds `active`; `VALIDATION_FAILED` adds `fields` (names and problems only, never the submitted value).

## Codes

| Status | `code` | `message` | Raised when | Notes |
|---|---|---|---|---|
| 400 | `INVALID_CODE` | Invalid or expired code | Family code unknown, used, or expired | Deliberately one code: a separate "expired" code would reveal that a code once existed. |
| 401 | `GUEST_DISABLED` | Guest access is currently off | PIN login while guest access is off or the PIN has expired | |
| 401 | `WRONG_PIN` | Wrong PIN | Guest PIN does not match | |
| 401 | `TOKEN_MISSING` | Missing authentication token | No bearer token | Sets `WWW-Authenticate: Bearer`. |
| 401 | `TOKEN_INVALID` | Invalid or expired token | Token fails verification or expired; user not found | |
| 401 | `REFRESH_INVALID` | Invalid refresh token | Refresh token fails verification, has no open session, or is for a guest | |
| 401 | `SESSION_REVOKED` | Session has been invalidated / Refresh token has been invalidated | Account version moved on (logout-all), or refresh session revoked | |
| 401 | `GUEST_ENDED` | Guest access has ended / Guest session has ended | Guest credential version changed | |
| 401 | `STREAM_TOKEN_INVALID` | Invalid or expired stream token / Not a stream token / Token not valid for this file / Stream token has no device | Media token fails checks | Media path. |
| 403 | `ADMIN_REQUIRED` | Guests cannot modify the library | A guest calls an admin-only endpoint | |
| 422 | `VALIDATION_FAILED` | That value was rejected. Check it and try again. | Request body fails schema validation | `fields` lists `field` and `problem`. |
| 429 | `RATE_LIMITED` | Too many attempts. Please try again in … | Login attempt limit reached | `retry_after_seconds`; `Retry-After` header. Limits: `U1.1.2`. |
| 503 | `SERVICE_UNAVAILABLE` | Service is temporarily unavailable. Please try again in a moment. | Database unreachable (any route), or an `/api/auth/*` request exceeds `AUTH_REQUEST_TIMEOUT_SECONDS` (U1.1.6) | Bot-status 503s use the same code with their own message. |
| 409 | `DEVICE_LIMIT` | Playback session revoked or device limit reached | Playback device limit | `active` lists the sessions. Defined in playback. |

## Not yet in this contract

Errors outside the auth surface still use plain-string `detail` (for example `File not found`, `Thumbnail not found`, `Guest access has ended` on playback). They move to this shape in the part that owns them (`K-21` in HANDOVER). Clients handle both shapes today.

## Changing a code

1. Add the code to `backend/app/errors.py` and to the table above.
2. Add a case to `backend/tests/test_auth_error_contract.py`.
3. Add it to the table in `web/src/lib/__tests__/contract.test.ts`, and map it in the client if it needs special handling.
4. Never reuse or rename a code.
