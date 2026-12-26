"""Alembic async migration environment for CediSmart.

Uses the async SQLAlchemy engine from app.core.database.
The database URL in alembic.ini is overridden here with the app's settings.
"""

import asyncio
from logging.config import fileConfig

from sqlalchemy.ext.asyncio import async_engine_from_config
from sqlalchemy.pool import NullPool

from alembic import context
from app.core.config import settings
from app.core.database import Base
from app.modules.accounts.models import FinancialAccount  # noqa: F401

# Import all models so that Base.metadata is fully populated.
from app.modules.auth.models import User, UserDeviceToken  # noqa: F401
from app.modules.budgets.models import Budget  # noqa: F401
from app.modules.categories.models import Category  # noqa: F401
from app.modules.transactions.models import Transaction  # noqa: F401
from app.modules.transactions.smart_category_models import SmartCategoryNotice, SmartCategoryRule  # noqa: F401
from app.modules.insights.models import InsightGrant  # noqa: F401
from app.modules.support.models import SupportTicket  # noqa: F401

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Override the sqlalchemy.url with the app's DATABASE_URL (strip sslmode
# for asyncpg compatibility — same logic as database.py).
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

_parsed = urlparse(settings.DATABASE_URL)
_qs = parse_qs(_parsed.query)
_ssl_mode = _qs.pop("sslmode", [None])[0]
_clean_query = urlencode(_qs, doseq=True)
_clean_url = urlunparse(_parsed._replace(query=_clean_query))
config.set_main_option("sqlalchemy.url", _clean_url)

_connect_args: dict = {}
if _ssl_mode in ("require", "verify-ca", "verify-full"):
    _connect_args["ssl"] = "require"


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode — generates SQL without a DB connection."""
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: object) -> None:
    """Run migrations within a connection context."""
    context.configure(connection=connection, target_metadata=target_metadata)  # type: ignore[arg-type]

    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    """Run migrations in 'online' mode — connects to the database."""
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=NullPool,
        connect_args=_connect_args,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
