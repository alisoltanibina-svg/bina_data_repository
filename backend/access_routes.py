"""Admin-managed grants and an explicit, initially disabled enforcement switch."""
import json
from fastapi import APIRouter,HTTPException,Request
from fastapi.responses import JSONResponse
from pydantic import Field,StrictInt
from sqlalchemy import text
from backend import database,access_control as access
from backend.input_security import InputBody


class Grant(InputBody):
    page_key: str = Field(min_length=1,max_length=60)
    province_scope: str = Field(pattern='^(all|selected)$')
    province_ids: list[StrictInt] = Field(default_factory=list,max_length=100)


class PermissionsBody(InputBody):
    version: int = Field(ge=0,strict=True)
    grants: list[Grant] = Field(max_length=1000)
    ticket_reference: str | None = Field(default=None,max_length=20)


class EnforcementBody(InputBody):
    enabled: bool = Field(strict=True)
    confirm_unassigned_locked: bool = False


def snapshot(user_id):
    with database.db_connection() as conn:
        user=database.fetchone_dict(conn,'SELECT id,is_admin,permissions_version FROM accounts.users WHERE id=:id',{'id':user_id})
        if not user:raise HTTPException(404,'حساب یافت نشد.')
        pages=database.fetchall_dicts(conn,access.ACCESS_CATALOG)
        grants=database.fetchall_dicts(conn,'SELECT page_key,province_scope FROM accounts.user_page_access WHERE user_id=:id',{'id':user_id})
        provinces=database.fetchall_dicts(conn,'SELECT page_key,province_id FROM accounts.user_page_provinces WHERE user_id=:id ORDER BY province_id',{'id':user_id})
        keys={page['page_key'] for page in pages}
        by_page={g['page_key']:{**g,'province_ids':[p['province_id'] for p in provinces if p['page_key']==g['page_key']]} for g in grants if g['page_key'] in keys}
        events=database.fetchall_dicts(conn,'''SELECT e.id,e.page_key,e.action,e.before,e.after,e.created_at,
          concat_ws(' ',u.first_name,u.last_name) AS actor_name FROM accounts.permission_events e LEFT JOIN accounts.users u ON u.id=e.actor_id
          WHERE e.user_id=:id ORDER BY e.id DESC LIMIT 50''',{'id':user_id})
        for event in events:event['created_at']=event['created_at'].isoformat()
        return dict(user_id=user_id,is_admin=user['is_admin'],version=user['permissions_version'],
            enforced=access.enforced(conn),pages=pages,provinces=access.province_catalog(conn),grants=list(by_page.values()),events=events)


def validate_request_context(context):
    if not isinstance(context,dict) or set(context)-{'page_key','province_ids'}:raise HTTPException(422,'اطلاعات درخواست دسترسی معتبر نیست.')
    key=context.get('page_key');ids=context.get('province_ids',[])
    if not isinstance(key,str) or not isinstance(ids,list) or len(ids)>100 or any(type(i) is not int for i in ids):raise HTTPException(422,'اطلاعات درخواست دسترسی معتبر نیست.')
    with database.db_connection() as conn:
        page=database.fetchone_dict(conn,f'SELECT * FROM ({access.ACCESS_CATALOG}) pages WHERE page_key=:key',{'key':key})
        valid={p['province_id'] for p in access.province_catalog(conn)}
    if not page or not set(ids)<=valid or (ids and not page['supports_provinces']):raise HTTPException(422,'صفحه یا استان درخواستی معتبر نیست.')
    return dict(page_key=key,province_ids=sorted(set(ids)))


def build_router(require_admin,require_user):
    router=APIRouter()
    def response(data):return JSONResponse(data,headers=access.NO_STORE)

    @router.get('/api/access/pages')
    def public_pages(request:Request):
        from backend.membership import profile_from_session_token,SESSION_COOKIE
        return response(access.capabilities(profile_from_session_token(request.cookies.get(SESSION_COOKIE) or '')))

    @router.get('/api/account/access')
    def own_access(request:Request):return response(access.capabilities(require_user(request)))

    @router.get('/api/admin/access/status')
    def status(request:Request):
        require_admin(request)
        with database.db_connection() as conn:
            users=database.fetchall_dicts(conn,f'''SELECT u.id,concat_ws(' ',u.first_name,u.last_name) AS name,
              count(a.page_key) AS granted_pages FROM accounts.users u LEFT JOIN accounts.user_page_access a ON a.user_id=u.id
              AND a.page_key IN (SELECT page_key FROM ({access.ACCESS_CATALOG}) pages)
              WHERE NOT u.is_admin AND u.is_active GROUP BY u.id ORDER BY u.id''')
            return response(dict(enforced=access.enforced(conn),users=users))

    @router.get('/api/admin/access/users/{user_id}')
    def user_access(user_id:int,request:Request):require_admin(request);return response(snapshot(user_id))

    @router.put('/api/admin/access/users/{user_id}')
    def save(user_id:int,body:PermissionsBody,request:Request):
        actor=require_admin(request)
        with database.db_session() as session:
            user=session.execute(text('SELECT id,is_admin,permissions_version FROM accounts.users WHERE id=:id FOR UPDATE'),{'id':user_id}).mappings().first()
            if not user:raise HTTPException(404,'حساب یافت نشد.')
            if user['is_admin']:raise HTTPException(409,'مدیران به همه بخش‌ها دسترسی دارند.')
            if user['permissions_version']!=body.version:raise HTTPException(409,'دسترسی‌ها توسط مدیر دیگری تغییر کرده‌اند؛ پرونده را دوباره باز کنید.')
            pages={p['page_key']:p for p in session.execute(text(access.ACCESS_CATALOG)).mappings()}
            old={p['page_key']:dict(p,province_ids=[]) for p in session.execute(text('SELECT page_key,province_scope FROM accounts.user_page_access WHERE user_id=:uid'),{'uid':user_id}).mappings()}
            for p in session.execute(text('SELECT page_key,province_id FROM accounts.user_page_provinces WHERE user_id=:uid ORDER BY province_id'),{'uid':user_id}).mappings():old[p['page_key']]['province_ids'].append(p['province_id'])
            provinces={p['province_id'] for p in session.execute(text('SELECT province_id FROM analytics.provinces WHERE is_national=0')).mappings()}
            desired={}
            for grant in body.grants:
                if grant.page_key in desired or grant.page_key not in pages or not pages[grant.page_key]['enabled']:raise HTTPException(422,'صفحه تکراری یا نامعتبر است.')
                ids=sorted(set(grant.province_ids))
                desired[grant.page_key]=dict(page_key=grant.page_key,province_scope=grant.province_scope,province_ids=ids)
                if grant.page_key=='surveys' and desired[grant.page_key]==old.get(grant.page_key):
                    continue
                if not set(ids)<=provinces or (grant.province_scope=='all' and ids) or (grant.province_scope=='selected' and (not ids or not pages[grant.page_key]['supports_provinces'])):raise HTTPException(422,'استان‌های دسترسی را مشخص کنید.')
            ticket_id=None
            if body.ticket_reference:
                ticket_id=session.execute(text("SELECT id FROM support.support_tickets WHERE reference=:ref AND user_id=:uid AND category='access_request'"),{'ref':body.ticket_reference,'uid':user_id}).scalar()
                if ticket_id is None:raise HTTPException(422,'تیکت درخواست دسترسی متعلق به این کاربر نیست.')
            changed=[key for key in pages if old.get(key)!=desired.get(key)]
            for key in changed:
                session.execute(text('DELETE FROM accounts.user_page_access WHERE user_id=:uid AND page_key=:key'),{'uid':user_id,'key':key})
                grant=desired.get(key)
                if grant:
                    session.execute(text('INSERT INTO accounts.user_page_access(user_id,page_key,province_scope,granted_by) VALUES(:uid,:key,:mode,:actor)'),{'uid':user_id,'key':key,'mode':grant['province_scope'],'actor':actor['id']})
                    for pid in grant['province_ids']:session.execute(text('INSERT INTO accounts.user_page_provinces VALUES(:uid,:key,:pid)'),{'uid':user_id,'key':key,'pid':pid})
                session.execute(text('''INSERT INTO accounts.permission_events(user_id,actor_id,page_key,action,before,after,ticket_id)
                  VALUES(:uid,:actor,:key,'grant_changed',CAST(:before AS jsonb),CAST(:after AS jsonb),:ticket)'''),
                  {'uid':user_id,'actor':actor['id'],'key':key,'before':json.dumps(old.get(key)), 'after':json.dumps(grant),'ticket':ticket_id})
            if changed:session.execute(text('UPDATE accounts.users SET permissions_version=permissions_version+1 WHERE id=:uid'),{'uid':user_id})
        return response(snapshot(user_id))

    @router.post('/api/admin/access/enforcement')
    def enforcement(body:EnforcementBody,request:Request):
        actor=require_admin(request)
        if body.enabled and not body.confirm_unassigned_locked:raise HTTPException(422,'تأیید کنید که بخش‌های بدون مجوز قفل خواهند شد.')
        with database.db_session() as session:
            session.execute(text("SELECT pg_advisory_xact_lock(741923830)"))
            old=session.execute(text("SELECT value FROM app.site_settings WHERE key='access_control_enforced' FOR UPDATE")).scalar()
            session.execute(text("INSERT INTO app.site_settings(key,value) VALUES('access_control_enforced',:value) ON CONFLICT(key) DO UPDATE SET value=excluded.value"),{'value':'true' if body.enabled else 'false'})
            if (old!='false')!=body.enabled:
                session.execute(text("INSERT INTO accounts.permission_events(actor_id,action,before,after) VALUES(:actor,'enforcement_changed',CAST(:before AS jsonb),CAST(:after AS jsonb))"),{'actor':actor['id'],'before':json.dumps({'enforced':old!='false'}),'after':json.dumps({'enforced':body.enabled})})
                session.execute(text('UPDATE accounts.users SET permissions_version=permissions_version+1'))
        return response(dict(enforced=body.enabled))
    return router
