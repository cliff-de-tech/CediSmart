"""Add per-profile smart category notices and remembered preferences."""

import sqlalchemy as sa
from alembic import op

revision = "f6a0481ce908"
down_revision = "d16a0fc32c11"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "smart_category_notices",
        sa.Column("transaction_id", sa.Uuid(), sa.ForeignKey("transactions.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("assigned_category_id", sa.Uuid(), sa.ForeignKey("categories.id", ondelete="SET NULL"), nullable=True),
        sa.Column("signature", sa.String(64), nullable=True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("source", sa.String(20), nullable=False),
        sa.Column("reason", sa.String(180), nullable=False),
        sa.Column("initial_category_name", sa.String(100), nullable=False),
        sa.Column("initial_reason", sa.String(180), nullable=False),
        sa.Column("created_category", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.TIMESTAMP(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_smart_notice_owner_created", "smart_category_notices", ["user_id", "created_at"])
    op.create_table(
        "smart_category_rules",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("signature", sa.String(64), primary_key=True),
        sa.Column("category_id", sa.Uuid(), sa.ForeignKey("categories.id", ondelete="CASCADE"), nullable=False),
        sa.Column("transaction_id", sa.Uuid(), sa.ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.TIMESTAMP(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("smart_category_rules")
    op.drop_index("ix_smart_notice_owner_created", table_name="smart_category_notices")
    op.drop_table("smart_category_notices")
