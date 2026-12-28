"""Store a ten-digit national ID when a user edits their profile."""
from alembic import op
import sqlalchemy as sa

revision = "0041_profile_national_id"
down_revision = "0040_login_otp"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("national_id", sa.String(10), nullable=True), schema="accounts")
    op.create_check_constraint(
        "ck_users_national_id", "users", "national_id ~ '^[0-9]{10}$'", schema="accounts"
    )


def downgrade():
    op.drop_constraint("ck_users_national_id", "users", schema="accounts", type_="check")
    op.drop_column("users", "national_id", schema="accounts")
