"""Store a private profile thumbnail on its owner."""

import sqlalchemy as sa
from alembic import op

revision = "b9e0a194a327"
down_revision = "81346763c91b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("avatar_url", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "avatar_url")
