"""Store book dates as numeric years

Revision ID: 0039_book_year
Revises: 0038_introduction_books
Create Date: 2026-12-16 15:57:31.921930
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0039_book_year'
down_revision: Union[str, Sequence[str], None] = '0038_introduction_books'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "books", "date", schema="introduction",
        existing_type=sa.Date(), type_=sa.Integer(),
        postgresql_using="EXTRACT(YEAR FROM date)::integer",
    )
    op.create_check_constraint(
        "ck_books_year", "books", "date BETWEEN 1 AND 9999", schema="introduction",
    )


def downgrade() -> None:
    op.drop_constraint("ck_books_year", "books", schema="introduction", type_="check")
    # Only the year survives the upgrade, so use January 1 on rollback.
    op.alter_column(
        "books", "date", schema="introduction",
        existing_type=sa.Integer(), type_=sa.Date(),
        postgresql_using="make_date(date, 1, 1)",
    )
