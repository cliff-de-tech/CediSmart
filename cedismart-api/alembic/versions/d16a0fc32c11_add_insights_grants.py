"""Add explicitly consented, read-only personal integration grants."""

import sqlalchemy as sa

from alembic import op

revision = "d16a0fc32c11"
down_revision = "c30adbc62175"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "insight_grants",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("key_digest", sa.String(64), nullable=True),
        sa.Column("pin_version", sa.String(64), nullable=True),
        sa.Column("issued_at", sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column("expires_at", sa.TIMESTAMP(timezone=True), nullable=True),
        sa.Column("failed_attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("blocked_until", sa.TIMESTAMP(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("insight_grants")
