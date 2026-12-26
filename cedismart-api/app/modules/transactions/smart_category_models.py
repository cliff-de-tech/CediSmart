"""Profile-scoped category decisions and opt-in recurring categorization rules."""

import uuid

from sqlalchemy import Boolean, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin


class SmartCategoryNotice(TimestampMixin, Base):
    __tablename__ = "smart_category_notices"
    __table_args__ = (Index("ix_smart_notice_owner_created", "user_id", "created_at"),)

    transaction_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    assigned_category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    signature: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    source: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str] = mapped_column(String(180), nullable=False)
    initial_category_name: Mapped[str] = mapped_column(String(100), nullable=False)
    initial_reason: Mapped[str] = mapped_column(String(180), nullable=False)
    created_category: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class SmartCategoryRule(TimestampMixin, Base):
    __tablename__ = "smart_category_rules"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    signature: Mapped[str] = mapped_column(String(64), primary_key=True)
    category_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("categories.id", ondelete="CASCADE"), nullable=False
    )
    # Keep the specific decision that most recently set the preference.
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )
