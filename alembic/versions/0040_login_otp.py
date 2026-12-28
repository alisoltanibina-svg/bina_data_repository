"""Allow login challenges and passwordless registration requests."""
from alembic import op

revision = "0040_login_otp"
down_revision = "0039_book_year"
branch_labels = None
depends_on = None


def _set_purposes(condition):
    name = "ck_otp_challenges_purpose"
    op.drop_constraint(name, "otp_challenges", schema="accounts", type_="check")
    op.create_check_constraint(name, "otp_challenges", condition, schema="accounts")


def upgrade():
    # Keep old challenges valid for workers still running during deployment.
    _set_purposes("purpose IN ('register', 'reset', 'login')")
    op.alter_column("registration_requests", "password_hash", schema="accounts", nullable=True)


def downgrade():
    op.execute("DELETE FROM accounts.otp_challenges WHERE purpose = 'login'")
    _set_purposes("purpose IN ('register', 'reset')")
    # An invalid hash cannot authenticate on legacy builds. Use SMS reset there.
    op.execute("UPDATE accounts.registration_requests SET password_hash = '!' WHERE password_hash IS NULL")
    op.alter_column("registration_requests", "password_hash", schema="accounts", nullable=False)
