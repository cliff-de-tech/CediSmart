"""CediSmart API — Application entry point.

Configures middleware, exception handlers, routers, and lifecycle hooks.
"""

import logging
import uuid
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from app.core.config import settings
from app.core.exceptions import register_exception_handlers
from app.core.redis import close_redis, init_redis

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Application lifespan — startup / shutdown
# ---------------------------------------------------------------------------


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    """Manage application lifecycle: startup and shutdown hooks."""
    # Startup
    logger.info("Starting CediSmart API [env=%s]", settings.ENVIRONMENT)
    await init_redis()
    logger.info("Redis connected.")
    try:
        async with _app.state.insights_mcp.session_manager.run():
            yield
    finally:
        await close_redis()
    # Shutdown
    logger.info("Redis disconnected. Shutting down.")


# ---------------------------------------------------------------------------
# Application factory
# ---------------------------------------------------------------------------


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    app = FastAPI(
        title="CediSmart API",
        description="Production-grade fintech budget management API for Ghana",
        version="2.0.0",
        docs_url="/docs" if settings.DEBUG else None,
        redoc_url="/redoc" if settings.DEBUG else None,
        lifespan=lifespan,
    )

    # -- Exception handlers --
    register_exception_handlers(app)
    app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)  # type: ignore[arg-type]

    # -- Middleware --
    _add_middleware(app)

    # -- Routers --
    _include_routers(app)

    from app.modules.insights.gateway import make_gateway

    insights_mcp, insights_http = make_gateway()
    app.state.insights_mcp = insights_mcp
    app.mount("/integrations", insights_http)

    # -- Attach slowapi limiter to app state (required for rate limiting) --
    from app.modules.auth.router import limiter

    app.state.limiter = limiter

    # -- Health check --
    @app.get("/health", tags=["Health"])
    async def health_check() -> dict[str, Any]:
        return {
            "status": "healthy",
            "version": "2.0.0",
            "has_gemini": bool(settings.GEMINI_API_KEY),
            "gemini_prefix": settings.GEMINI_API_KEY[:6] if settings.GEMINI_API_KEY else "",
        }

    return app


# ---------------------------------------------------------------------------
# Middleware
# ---------------------------------------------------------------------------


def _add_middleware(app: FastAPI) -> None:
    """Register all middleware on the application."""

    # CORS — configurable origins, never wildcard in production
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins_list,
        allow_origin_regex=r"^https://([a-z0-9-]+--)?cedismartweb\.netlify\.app$",
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    # Request ID — attach a unique ID to every request for tracing
    @app.middleware("http")
    async def request_id_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        request_id = request.headers.get("X-Request-ID", str(uuid.uuid4()))
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response

    # Security headers
    @app.middleware("http")
    async def security_headers_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return response


# ---------------------------------------------------------------------------
# Router registration
# ---------------------------------------------------------------------------


def _include_routers(app: FastAPI) -> None:
    """Include all module routers under /api/v1/."""
    from app.modules.auth.router import router as auth_router

    app.include_router(auth_router, prefix="/api/v1/auth", tags=["Auth"])

    from app.modules.users.router import router as users_router

    app.include_router(users_router, prefix="/api/v1/users", tags=["Users"])

    from app.modules.accounts.router import router as accounts_router

    app.include_router(accounts_router, prefix="/api/v1/accounts", tags=["Accounts"])

    from app.modules.categories.router import router as categories_router

    app.include_router(categories_router, prefix="/api/v1/categories", tags=["Categories"])

    from app.modules.transactions.router import router as transactions_router

    app.include_router(transactions_router, prefix="/api/v1/transactions", tags=["Transactions"])

    from app.modules.transactions.smart_category_router import router as smart_category_router

    app.include_router(
        smart_category_router,
        prefix="/api/v1/transactions/smart-categories",
        tags=["Smart Categorization"],
    )

    from app.modules.budgets.router import router as budgets_router

    app.include_router(budgets_router, prefix="/api/v1/budgets", tags=["Budgets"])

    from app.modules.reports.router import router as reports_router

    app.include_router(reports_router, prefix="/api/v1/reports", tags=["Reports"])

    from app.modules.insights.router import router as insights_router

    app.include_router(insights_router, prefix="/api/v1/insights", tags=["Insights"])

    from app.modules.support.router import router as support_router
    from app.modules.support.sync import router as sync_router

    app.include_router(sync_router, prefix="/api/v1/sync", tags=["Sync"])

    app.include_router(support_router, prefix="/api/v1/support", tags=["Support"])

    from app.modules.billing.router import router as billing_router

    app.include_router(billing_router, prefix="/api/v1/billing", tags=["Billing"])


# ---------------------------------------------------------------------------
# Module-level app instance (used by uvicorn)
# ---------------------------------------------------------------------------

app = create_app()
