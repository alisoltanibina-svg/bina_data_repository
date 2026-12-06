"""Statistical yearbooks catalog and dimension-coded observations."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = '0035_statistical_yearbooks'
down_revision = '0034_single_cultural_center'
branch_labels = depends_on = None


def upgrade():
    op.execute('CREATE SCHEMA statistics')
    op.create_table('stat_books',
        sa.Column('book', sa.Text(), primary_key=True),
        sa.Column('table', sa.Text(), primary_key=True),
        sa.Column('stat_name', sa.Text(), primary_key=True),
        sa.CheckConstraint('btrim(book) <> \'\' AND btrim("table") <> \'\' AND btrim(stat_name) <> \'\'', name='ck_stat_books_names'),
        schema='statistics')
    op.create_table('stat_values',
        sa.Column('id', sa.Integer(), sa.Identity(), primary_key=True),
        sa.Column('book', sa.Text(), nullable=False),
        sa.Column('table', sa.Text(), nullable=False),
        sa.Column('stat_name', sa.Text(), nullable=False),
        sa.Column('year', sa.Integer(), nullable=False),
        sa.Column('value', sa.Numeric(), nullable=True),
        sa.Column('dim_cat_values', JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.ForeignKeyConstraint(['book', 'table', 'stat_name'],
            ['statistics.stat_books.book', 'statistics.stat_books.table', 'statistics.stat_books.stat_name'],
            name='fk_stat_values_catalog', onupdate='CASCADE', ondelete='RESTRICT'),
        sa.UniqueConstraint('book', 'table', 'stat_name', 'year', 'dim_cat_values', name='uq_stat_values_observation'),
        sa.CheckConstraint('year BETWEEN 1 AND 9999', name='ck_stat_values_year'),
        sa.CheckConstraint("jsonb_typeof(dim_cat_values) = 'object'", name='ck_stat_values_dimensions'),
        sa.CheckConstraint("value IS NULL OR value::text NOT IN ('NaN', 'Infinity', '-Infinity')", name='ck_stat_values_finite'),
        schema='statistics')
    op.create_index('idx_stat_values_selection', 'stat_values', ['book', 'table', 'stat_name', 'year'], schema='statistics')
    op.create_index('idx_stat_values_dimensions', 'stat_values', ['dim_cat_values'], schema='statistics', postgresql_using='gin')
    # Validate direct SQL imports as well as the supplied importer. Normalize codes
    # to strings just like explorer_dimensions.dimension_values; labels stay shared.
    op.execute('''CREATE FUNCTION statistics.validate_stat_dimensions() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE item record; normalized jsonb := '{}'::jsonb;
        BEGIN
            IF jsonb_typeof(NEW.dim_cat_values) IS DISTINCT FROM 'object' THEN
                RAISE EXCEPTION 'dim_cat_values must be a JSON object' USING ERRCODE = '23514';
            END IF;
            FOR item IN SELECT key, value FROM jsonb_each(NEW.dim_cat_values) LOOP
                IF jsonb_typeof(item.value) NOT IN ('string', 'number') OR NOT EXISTS (
                    SELECT 1 FROM analytics.dimensions d WHERE d.dimension_name = item.key
                        AND d.dimension_value = (item.value #>> '{}')) THEN
                    RAISE EXCEPTION 'Unknown statistics dimension code: % = %', item.key, item.value
                        USING ERRCODE = '23514';
                END IF;
                normalized := normalized || jsonb_build_object(item.key, item.value #>> '{}');
            END LOOP;
            NEW.dim_cat_values := normalized;
            RETURN NEW;
        END $$''')
    op.execute('''CREATE TRIGGER validate_stat_dimensions BEFORE INSERT OR UPDATE OF dim_cat_values
        ON statistics.stat_values FOR EACH ROW EXECUTE FUNCTION statistics.validate_stat_dimensions()''')
    # Imported module catalogs may retain the legacy capitalized column name.
    op.execute('''DO $$ DECLARE name_column text; BEGIN
        SELECT column_name INTO name_column FROM information_schema.columns
            WHERE table_schema='analytics' AND table_name='modules' AND lower(column_name)='module_name';
        IF name_column IS NULL THEN RAISE EXCEPTION 'analytics.modules has no module_name'; END IF;
        EXECUTE format($seed$INSERT INTO analytics.modules (%I, ref_table, description, topic, subtopic, indicator, "filter")
            SELECT %L, %L, %L, %L, %L, %L, %L WHERE NOT EXISTS (
                SELECT 1 FROM analytics.modules m WHERE lower(replace(replace(to_jsonb(m)->>%L, ' ', ''), chr(8204), ''))
                    IN ('آمارنامهها', 'آمارنامه', 'statisticalyearbooks', 'statistics', 'statisticalyearbook')
                    OR lower(m.ref_table) = 'statistics.stat_books')$seed$,
            name_column, 'آمارنامه‌ها', 'statistics.stat_books', 'کاوش داده‌های آمارنامه در سطح کشور، استان و شهرستان',
            'book', 'table', 'stat_name', 'dim_cat_values', name_column);
        END $$''')


def downgrade():
    # Do not silently erase operator-imported statistics or module catalog entries.
    raise RuntimeError('Yearbooks downgrade deletes imported data. Restore a reviewed backup instead.')
