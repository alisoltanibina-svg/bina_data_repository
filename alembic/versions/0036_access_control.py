"""Per-user page grants and provincial scope; enforcement starts disabled."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = '0036_access_control'
down_revision = '0035_statistical_yearbooks'
branch_labels = depends_on = None


def upgrade():
    op.add_column('users', sa.Column('permissions_version', sa.BigInteger(), nullable=False, server_default='0'), schema='accounts')
    op.add_column('provinces', sa.Column('province_id', sa.BigInteger(), sa.Identity(), nullable=False), schema='analytics')
    op.create_unique_constraint('uq_provinces_identity', 'provinces', ['province_id'], schema='analytics')
    op.add_column('support_tickets', sa.Column('request_context', JSONB(), nullable=True), schema='support')
    op.create_table('access_pages',
        sa.Column('page_key', sa.String(60), primary_key=True),
        sa.Column('title', sa.Text(), nullable=False),
        sa.Column('entry_path', sa.Text(), nullable=False),
        sa.Column('supports_provinces', sa.Boolean(), nullable=False, server_default='false'),
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default='true'),
        sa.Column('sort_order', sa.Integer(), nullable=False, server_default='0'),
        sa.CheckConstraint("page_key ~ '^[a-z][a-z0-9_]{0,59}$' AND page_key NOT IN ('atlas','explorer','account','tickets')",name='ck_access_page_key'),
        schema='accounts')
    op.create_table('user_page_access',
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('accounts.users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('page_key', sa.String(60), sa.ForeignKey('accounts.access_pages.page_key', ondelete='RESTRICT'), primary_key=True),
        sa.Column('province_scope', sa.String(12), nullable=False),
        sa.Column('granted_by', sa.Integer(), sa.ForeignKey('accounts.users.id', ondelete='SET NULL')),
        sa.Column('created_at',sa.DateTime(timezone=True),nullable=False,server_default=sa.func.now()),
        sa.Column('updated_at',sa.DateTime(timezone=True),nullable=False,server_default=sa.func.now()),
        sa.CheckConstraint("province_scope IN ('all','selected')",name='ck_access_province_scope'),schema='accounts')
    op.create_table('user_page_provinces',
        sa.Column('user_id',sa.Integer(),primary_key=True),
        sa.Column('page_key',sa.String(60),primary_key=True),
        sa.Column('province_id',sa.BigInteger(),sa.ForeignKey('analytics.provinces.province_id',ondelete='RESTRICT'),primary_key=True),
        sa.ForeignKeyConstraint(['user_id','page_key'],['accounts.user_page_access.user_id','accounts.user_page_access.page_key'],ondelete='CASCADE'),schema='accounts')
    op.create_table('permission_events',
        sa.Column('id',sa.BigInteger(),sa.Identity(),primary_key=True),
        sa.Column('user_id',sa.Integer(),sa.ForeignKey('accounts.users.id',ondelete='SET NULL')),
        sa.Column('actor_id',sa.Integer(),sa.ForeignKey('accounts.users.id',ondelete='SET NULL')),
        sa.Column('page_key',sa.String(60),sa.ForeignKey('accounts.access_pages.page_key',ondelete='RESTRICT')),
        sa.Column('action',sa.String(32),nullable=False),
        sa.Column('before',JSONB(),nullable=False),sa.Column('after',JSONB(),nullable=False),
        sa.Column('ticket_id',sa.Integer(),sa.ForeignKey('support.support_tickets.id',ondelete='SET NULL')),
        sa.Column('created_at',sa.DateTime(timezone=True),nullable=False,server_default=sa.func.now()),schema='accounts')
    op.create_index('idx_permission_events_user_created','permission_events',['user_id','created_at'],schema='accounts')
    pages=[('dashboards','نماگرها','explorer.html?module=dashboards',True,0),
           ('statistics','آمارنامه‌ها','statistics.html',True,1),('locations','مکان‌ها','locations.html',True,2),
           ('surveys','پیمایش‌ها','explorer.html?module=surveys',True,3),
           ('actors','کنشگران','explorer.html?module=actors',True,4),
           ('profiles','نمایه','explorer.html?module=profiles',True,5),
           ('typologies','گونه‌شناسی','explorer.html?module=typologies',True,6)]
    table=sa.table('access_pages',sa.column('page_key'),sa.column('title'),sa.column('entry_path'),sa.column('supports_provinces'),sa.column('sort_order'),schema='accounts')
    op.bulk_insert(table,[dict(zip(['page_key','title','entry_path','supports_provinces','sort_order'],row)) for row in pages])
    op.execute("INSERT INTO app.site_settings (key,value) VALUES ('access_control_enforced','false') ON CONFLICT (key) DO NOTHING")
    op.execute('''CREATE FUNCTION accounts.check_page_provinces() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE uid integer; page text; mode text; regional boolean; n integer;
    BEGIN
      uid:=COALESCE(NEW.user_id,OLD.user_id); page:=COALESCE(NEW.page_key,OLD.page_key);
      SELECT a.province_scope,p.supports_provinces INTO mode,regional FROM accounts.user_page_access a
        JOIN accounts.access_pages p USING(page_key) WHERE a.user_id=uid AND a.page_key=page;
      IF NOT FOUND THEN RETURN NULL; END IF;
      SELECT count(*) INTO n FROM accounts.user_page_provinces WHERE user_id=uid AND page_key=page;
      IF (mode='selected' AND (n=0 OR NOT regional)) OR (mode='all' AND n<>0) OR EXISTS (
        SELECT 1 FROM accounts.user_page_provinces g JOIN analytics.provinces p USING(province_id)
        WHERE g.user_id=uid AND g.page_key=page AND p.is_national<>0) THEN
        RAISE EXCEPTION 'Invalid page province scope' USING ERRCODE='23514';
      END IF; RETURN NULL;
    END $$''')
    for table in ('user_page_access','user_page_provinces'):
        op.execute(f'''CREATE CONSTRAINT TRIGGER check_page_provinces AFTER INSERT OR UPDATE OR DELETE ON accounts.{table}
          DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounts.check_page_provinces()''')
    op.execute('''CREATE FUNCTION accounts.resolve_scope_province(dims jsonb, mapping jsonb, totals jsonb) RETURNS bigint
      LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      WITH fields AS (SELECT key,value FROM jsonb_each_text(dims) d
        WHERE mapping ? key AND NOT COALESCE((totals->key) ? value,false)),
      candidates AS (SELECT DISTINCT jsonb_array_elements_text(COALESCE(mapping->key->value,'[]'::jsonb)) AS id FROM fields),
      matched AS (SELECT id FROM candidates c WHERE NOT EXISTS (SELECT 1 FROM fields f
        WHERE NOT COALESCE((mapping->f.key->f.value) ? c.id,false)))
      SELECT CASE WHEN count(*)=1 THEN min(id)::bigint ELSE NULL END FROM matched
      $$''')
    op.execute('''CREATE FUNCTION accounts.immutable_permission_event() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Permission history is append-only' USING ERRCODE='23514'; END IF;
        IF (to_jsonb(NEW)-'user_id'-'actor_id'-'ticket_id') IS DISTINCT FROM (to_jsonb(OLD)-'user_id'-'actor_id'-'ticket_id')
          OR (NEW.user_id IS DISTINCT FROM OLD.user_id AND NEW.user_id IS NOT NULL)
          OR (NEW.actor_id IS DISTINCT FROM OLD.actor_id AND NEW.actor_id IS NOT NULL)
          OR (NEW.ticket_id IS DISTINCT FROM OLD.ticket_id AND NEW.ticket_id IS NOT NULL) THEN
          RAISE EXCEPTION 'Permission history is append-only' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$''')
    op.execute('''CREATE TRIGGER immutable_permission_event BEFORE UPDATE OR DELETE ON accounts.permission_events
      FOR EACH ROW EXECUTE FUNCTION accounts.immutable_permission_event()''')


def downgrade():
    raise RuntimeError('Access-control rollback requires a reviewed backup; grants and audit history must not be erased.')
