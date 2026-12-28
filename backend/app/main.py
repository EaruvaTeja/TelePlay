"""
FastAPI main application with Telegram MTProto client lifecycle.

Production features:
- Split health checks: /health (liveness) + /health/ready (readiness with DB/Telegram)
- Supervised sync task with proper cancellation on shutdown
- Fatal Telegram client startup failures (app won't report ready if bot can't connect)
- Security headers on all non-streaming routes + media routes
- CORS configured for production origins
- No internal cache stats exposed publicly
"""

import asyncio
import logging
import re
import socket
import time
from contextlib import asynccontextmanager

import psutil
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from fastapi.exceptions import RequestValidationError

from .body_limit import BodyLimitMiddleware
from .request_budget import AuthRequestBudget
from sqlalchemy.exc import DBAPIError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError

from .config import get_settings
from .database import async_session, engine, init_db, report_schema_drift
from .routers import auth_router, files_router, playback, streaming_router
from .telegram import (
    get_telegram_health_failure,
    start_all_clients,
    stop_all_clients,
    tg_client,
)

# Make application logs visible (uvicorn only configures its own loggers by default).
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
)
logging.getLogger("pyrogram").setLevel(logging.WARNING)
logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)
# aiosqlite logs every statement with its bound parameters at DEBUG (login codes included). U1.1.7.
logging.getLogger("aiosqlite").setLevel(logging.WARNING)

logger = logging.getLogger(__name__)
settings = get_settings()

# Track the sync task so we can cancel it on shutdown
_sync_task: asyncio.Task | None = None


async def _supervised_sync():
    """
    Run sync_with_channel with proper error handling and logging.
    This task is supervised - errors are logged but don't crash the app.
    """
    from .bot import sync_with_channel
    
    try:
        logger.info("Starting background sync with Telegram storage channel...")
        candidates = await sync_with_channel(confirm=False)
        logger.info(
            "Background sync dry-run complete: %d candidate deletions; nothing removed",
            candidates,
        )
    except Exception as e:
        # Log but don't crash - sync is best-effort
        logger.error("Background sync failed: %s", e, exc_info=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan - start/stop Telegram clients, init DB, supervise sync."""
    global _sync_task

    # Register bot handlers (module-level decorators in bot.py).
    # Must happen before start_all_clients() so Pyrogram has them on connect.
    # Kept independent of SYNC_ON_STARTUP so handlers are always registered.
    tg_client.loop = asyncio.get_running_loop()
    from . import bot  # noqa: F401
    await asyncio.sleep(0)

    handler_count = sum(len(group) for group in tg_client.dispatcher.groups.values())
    logger.info("Bot handlers registered: %d", handler_count)
    if handler_count == 0:
        raise RuntimeError("Bot handlers were not registered; refusing startup")

    logger.info("Starting Media Hub Backend...")
    
    # 1. Initialize database
    await init_db()
    from .media_probe import find_ffprobe
    if find_ffprobe() is None:
        logger.warning("ffprobe not found: new uploads keep audio_tracks NULL (not probed) until it is installed")
    try:
        for item in await report_schema_drift():
            logger.error("Schema drift at boot: %s. Run scripts/migrate_schema.py (dry run first).", item)
    except Exception:  # noqa: BLE001
        logger.exception("Schema drift check failed; continuing")
    logger.info("Database initialized")
    
    # 2. Start Telegram clients (main client failure is FATAL - raises exception)
    #    Helper client failures are logged but don't crash the app
    try:
        await start_all_clients()
        logger.info("Telegram clients started")
    except Exception as e:
        logger.critical("Failed to start Telegram main client: %s", e)
        raise  # Fatal - app won't start without main bot
    
    # 3. Start supervised sync task (best-effort, errors logged but not fatal)
    if settings.sync_on_startup:
        _sync_task = asyncio.create_task(_supervised_sync(), name="sync_task")
    else:
        logger.info("Startup sync disabled (SYNC_ON_STARTUP=false)")
    
    yield
    
    # Shutdown sequence
    logger.info("Shutting down...")
    
    # 4. Cancel sync task if running
    if _sync_task and not _sync_task.done():
        logger.info("Cancelling background sync task...")
        _sync_task.cancel()
        try:
            await asyncio.wait_for(_sync_task, timeout=5.0)
        except asyncio.CancelledError:
            logger.info("Sync task cancelled")
        except asyncio.TimeoutError:
            logger.warning("Sync task did not cancel within 5 seconds")
        except Exception as e:
            logger.warning("Error during sync task cancellation: %s", e)
    
    # 5. Stop Telegram clients
    await stop_all_clients()
    logger.info("Telegram clients stopped")
    
    # 6. Dispose database engine to prevent connection leaks
    await engine.dispose()
    logger.info("Database engine disposed")
    
    logger.info("Shutdown complete")


# ============================================================================
# FastAPI Application
# ============================================================================

_API_DOCS = get_settings().expose_api_docs
app = FastAPI(
    title="Media Hub API",
    description="Private Telegram media streaming",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _API_DOCS else None,
    redoc_url="/redoc" if _API_DOCS else None,
    openapi_url="/openapi.json" if _API_DOCS else None,
)


class _RedactStreamTokens(logging.Filter):
    """Stream tokens travel in the query string (?t=...). The access log keeps the path, never the token."""

    _TOKEN = re.compile(r"([?&]t=)[^&\s]+")

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(
                self._TOKEN.sub(r"\1<redacted>", arg) if isinstance(arg, str) else arg for arg in record.args
            )
        return True


logging.getLogger("uvicorn.access").addFilter(_RedactStreamTokens())


async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    """422 in the documented error shape (U1.1.5). Reports field names and problems only."""
    fields = [
        {
            "field": ".".join(str(part) for part in err.get("loc", ()) if part != "body"),
            "problem": str(err.get("msg", "invalid")),
        }
        for err in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "detail": {
                "code": "VALIDATION_FAILED",
                "message": "That value was rejected. Check it and try again.",
                "fields": fields,
            },
        },
    )


app.add_exception_handler(RequestValidationError, validation_error_handler)


async def service_unavailable_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.warning("Service temporarily unavailable (%s)", type(exc).__name__)
    return JSONResponse(
        status_code=503,
        content={
            "detail": {
                "code": "SERVICE_UNAVAILABLE",
                "message": "Service is temporarily unavailable. Please try again in a moment.",
            },
        },
    )


for connection_error in (
    OperationalError,
    DBAPIError,
    socket.gaierror,
    ConnectionError,
    OSError,
):
    app.add_exception_handler(connection_error, service_unavailable_handler)


async def pool_timeout_handler(request: Request, exc: PoolTimeoutError) -> JSONResponse:
    """All pooled DB connections were busy for pool_timeout seconds.

    Answer with a retryable 503 instead of a generic 500, and log the route so the next
    incident shows which endpoint was waiting (the cause of earlier pool exhaustion was not
    attributable from the logs).
    """
    logger.warning(
        "DB pool busy: %s %s waited for a connection (%s)",
        request.method,
        request.url.path,
        type(exc).__name__,
    )
    return JSONResponse(
        status_code=503,
        headers={"Retry-After": "2"},
        content={
            "detail": {
                "code": "DB_BUSY",
                "message": "The server is busy. Please try again in a moment.",
            },
        },
    )


app.add_exception_handler(PoolTimeoutError, pool_timeout_handler)


# ============================================================================
# CORS Middleware
# ============================================================================

# Added before CORS so that CORS is outermost and its headers also reach a budget 503 (U1.1.6).
app.add_middleware(AuthRequestBudget)
app.add_middleware(BodyLimitMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Range", "X-Device-Id"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "X-Remux-Codecs", "X-Remux-Start"],
)


# ============================================================================
# Security Headers Middleware
# ============================================================================

@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    """
    Add security headers to all responses.

    For streaming routes, we apply nosniff and CSP headers at the response level
    (not by wrapping the generator) to avoid breaking Range requests and cancellation.
    """
    response = await call_next(request)
    
    # Security headers for all responses
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    
    # Additional CSP for media routes
    if request.url.path.startswith("/api/stream/"):
        response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    
    return response


# ============================================================================
# Router Registration
# ============================================================================

app.include_router(auth_router, prefix="/api")
app.include_router(files_router, prefix="/api")
app.include_router(streaming_router, prefix="/api")
app.include_router(playback.router, prefix="/api")

# Note: folders_router is NOT included (folders router was deleted in File 3)


# ============================================================================
# Health Check Endpoints
# ============================================================================

@app.get("/health")
async def health_liveness():
    """
    Liveness probe - basic process health.
    
    Returns 200 if the process is running. Does NOT check database or Telegram
    connectivity. Use /health/ready for full readiness checks.
    
    This endpoint is safe to call frequently by load balancers and orchestrators.
    """
    mem = psutil.virtual_memory()
    return {
        "status": "alive",
        "memory": {
            "total_mb": mem.total // (1024 * 1024),
            "used_mb": mem.used // (1024 * 1024),
            "percent": mem.percent,
        },
    }


TELEGRAM_READY_CACHE_SECONDS = 30.0
_telegram_ready_until = 0.0


async def _telegram_ready_cached() -> bool:
    """Live get_me, reused for TELEGRAM_READY_CACHE_SECONDS after a success.

    Frequent probes must not each cost a Telegram round trip. Failures are never
    cached, so a broken session shows up on the next probe.
    """
    global _telegram_ready_until
    if time.monotonic() < _telegram_ready_until:
        return True
    me = await tg_client.get_me()
    if me is None:
        return False
    _telegram_ready_until = time.monotonic() + TELEGRAM_READY_CACHE_SECONDS
    return True


@app.get("/health/ready")
async def health_readiness():
    """
    Readiness probe - checks database and Telegram connectivity.
    
    Returns 200 only if:
    - Database is reachable and can execute queries
    - Telegram main client is connected and authorized
    
    Returns 503 if any required dependency is unavailable.
    
    This endpoint should NOT be called frequently (e.g., every 5 seconds) as it
    performs actual database queries and Telegram API calls. Use /health for
    frequent liveness checks.
    """
    checks = {
        "database": False,
        "telegram": False,
    }
    
    # Check database connectivity
    try:
        async with async_session() as db:
            # Simple query to verify DB is reachable
            result = await db.execute(text("SELECT 1"))
            checks["database"] = result.scalar() == 1
    except Exception as e:
        logger.warning("Database health check failed: %s", e)
        checks["database"] = False
    
    # Check Telegram main client connectivity
    telegram_failure = get_telegram_health_failure()
    if telegram_failure:
        checks["telegram"] = False
    else:
        try:
            if tg_client is None:
                checks["telegram"] = False
            else:
                # Live get_me, reused briefly after a success (see _telegram_ready_cached).
                checks["telegram"] = await _telegram_ready_cached()
        except Exception as e:
            logger.warning("Telegram health check failed (%s)", type(e).__name__)
            checks["telegram"] = False
    
    # Determine overall status
    all_healthy = all(checks.values())
    status_code = 200 if all_healthy else 503
    
    response = {
        "status": "ready" if all_healthy else "not_ready",
        "checks": checks,
    }
    if telegram_failure:
        response["telegram_reason"] = telegram_failure
    
    # Return with appropriate status code
    from fastapi.responses import JSONResponse
    return JSONResponse(content=response, status_code=status_code)


# ============================================================================
# Development Server
# ============================================================================

if __name__ == "__main__":
    import uvicorn
    
    logger.info("Starting development server...")
    uvicorn.run(
        "app.main:app",
        host=settings.server_host,
        port=settings.server_port,
        reload=True,
        log_level="info",
    )