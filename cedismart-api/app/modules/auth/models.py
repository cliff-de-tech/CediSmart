"""User model — the core identity model for CediSmart."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import TIMESTAMP, Boolean, ForeignKey, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, TimestampMixin


class User(TimestampMixin, Base):
    """A registered CediSmart user.

    Identity is phone-first (Ghana market). Email is optional.
    PIN is stored as a bcrypt hash — never plaintext.
    """

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    phone: Mapped[str] = mapped_column(String(20), unique=True, nullable=False, index=True)
    clerk_user_id: Mapped[str | None] = mapped_column(
        String(100), unique=True, nullable=True, index=True
    )
    email: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    full_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # NULL allows one-time recovery from legacy storage. Empty means explicitly removed.
    avatar_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    pin_hash: Mapped[str] = mapped_column(String(60), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, server_default="GHS")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))
    is_premium: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))
    premium_expires_at: Mapped[datetime | None] = mapped_column(
        TIMESTAMP(timezone=True), nullable=True
    )
    trial_started_at: Mapped[datetime | None] = mapped_column(
        TIMESTAMP(timezone=True), nullable=True
    )
    kyc_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    ghana_card: Mapped[str | None] = mapped_column(String(20), nullable=True)

    # --- Relationships ---
    accounts: Mapped[list["FinancialAccount"]] = relationship(
        "FinancialAccount",
        back_populates="user",
        lazy="selectin",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    transactions: Mapped[list["Transaction"]] = relationship(
        "Transaction",
        back_populates="user",
        lazy="noload",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    categories: Mapped[list["Category"]] = relationship(
        "Category",
        back_populates="user",
        lazy="noload",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    budgets: Mapped[list["Budget"]] = relationship(
        "Budget",
        back_populates="user",
        lazy="noload",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    device_tokens: Mapped[list["UserDeviceToken"]] = relationship(
        "UserDeviceToken",
        back_populates="user",
        lazy="noload",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @property
    def has_premium_access(self) -> bool:
        """Check if user has premium access (either paid or within active 7-day free trial)."""
        if self.is_premium:
            return True
        if self.trial_started_at:
            from datetime import timedelta

            start = self.trial_started_at
            if start.tzinfo is None:
                start = start.replace(tzinfo=UTC)
            now = datetime.now(UTC)
            return now - start < timedelta(days=7)
        return False

    @property
    def is_trial_active(self) -> bool:
        """Check if user has a trial currently running and active."""
        if self.is_premium:
            return False
        if self.trial_started_at:
            from datetime import timedelta

            start = self.trial_started_at
            if start.tzinfo is None:
                start = start.replace(tzinfo=UTC)
            now = datetime.now(UTC)
            return now - start < timedelta(days=7)
        return False

    @property
    def trial_days_remaining(self) -> int:
        """Get remaining days of trial."""
        if self.trial_started_at:
            start = self.trial_started_at
            if start.tzinfo is None:
                start = start.replace(tzinfo=UTC)
            now = datetime.now(UTC)
            diff = now - start
            days_passed = int(max(0.0, diff.total_seconds()) // 86400)
            return max(0, 7 - days_passed)
        return 0

    def __repr__(self) -> str:
        return f"<User id={self.id} phone={self.phone}>"


class UserDeviceToken(TimestampMixin, Base):
    """A user's registered device token for push notifications."""

    __tablename__ = "user_device_tokens"

    id: Mapped[uuid.UUID] = mapped_column(
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    device_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    platform: Mapped[str] = mapped_column(String(20), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"))

    user: Mapped["User"] = relationship("User", back_populates="device_tokens", lazy="raise")


# Resolve forward references — these imports are for type-checking only.
# The actual models are defined in their respective modules.
from app.modules.accounts.models import FinancialAccount  # noqa: E402, F401
from app.modules.budgets.models import Budget  # noqa: E402, F401
from app.modules.categories.models import Category  # noqa: E402, F401
from app.modules.transactions.models import Transaction  # noqa: E402, F401
