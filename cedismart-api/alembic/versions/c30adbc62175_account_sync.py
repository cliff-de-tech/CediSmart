"""Account-scoped conversations and change cursors."""

import sqlalchemy as sa
from alembic import op

revision = "c30adbc62175"
down_revision = "b9e0a194a327"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "conversations",
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("thread", sa.String(90), primary_key=True),
        sa.Column("messages", sa.JSON(), nullable=False),
        sa.Column("pinned", sa.Boolean(), nullable=False),
        sa.Column("deleted", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "sync_clocks",
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("ledger", sa.String(32), nullable=False),
        sa.Column("chats", sa.String(32), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("sync_clocks")
    op.drop_table("conversations")
