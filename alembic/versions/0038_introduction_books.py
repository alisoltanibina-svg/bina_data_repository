"""Create introduction.books

Revision ID: 0038_introduction_books
Revises: 0037_surveys
Create Date: 2026-12-16 15:37:55.009865
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0038_introduction_books'
down_revision: Union[str, Sequence[str], None] = '0037_surveys'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE SCHEMA introduction")
    op.create_table(
        "books",
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("book_id", sa.Integer(), sa.Identity(), primary_key=True),
        sa.Column("cover_url", sa.Text(), nullable=True),
        sa.Column("date", sa.Date(), nullable=True),
        sa.Column("author", sa.Text(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.CheckConstraint(r"title ~ '\S'", name="ck_books_title_nonblank"),
        sa.CheckConstraint(r"author ~ '\S'", name="ck_books_author_nonblank"),
        schema="introduction",
    )


def downgrade() -> None:
    op.drop_table("books", schema="introduction")
    op.execute("DROP SCHEMA introduction")
