"""SupportTicket model — stores AI support chat tickets and diagnostic logs."""

import uuid
from typing import Any

from sqlalchemy import JSON, Boolean, ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, TimestampMixin


class SupportTicket(TimestampMixin, Base):
    """Stores support tickets created by users during AI support escalation,
    including full chat history transcripts and device diagnostics.
    """

    __tablename__ = "support_tickets"
    __table_args__ = (
        Index("idx_support_tickets_phone", "phone"),
        Index("idx_support_tickets_resolved", "is_resolved"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    phone: Mapped[str] = mapped_column(
        String(30), nullable=False, server_default=text("'Anonymous'")
    )
    user_query: Mapped[str] = mapped_column(String, nullable=False)
    chat_history: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    device_diagnostics: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    is_resolved: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("false"))

    def __repr__(self) -> str:
        return f"<SupportTicket id={self.id} phone={self.phone} resolved={self.is_resolved}>"


class Conversation(TimestampMixin, Base):
    """A text-only transcript. Deleted rows keep only a tombstone for offline clients."""

    __tablename__ = "conversations"
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    thread: Mapped[str] = mapped_column(String(90), primary_key=True)
    messages: Mapped[list[dict[str, str]]] = mapped_column(JSON)
    pinned: Mapped[bool] = mapped_column(default=False)
    deleted: Mapped[bool] = mapped_column(default=False)


class SyncClock(Base):
    __tablename__ = "sync_clocks"
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    ledger: Mapped[str] = mapped_column(String(32), default="")
    chats: Mapped[str] = mapped_column(String(32), default="")
