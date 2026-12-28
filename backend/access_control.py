"""Per-request authorization. Worker processes without a request keep service scope."""
from contextvars import ContextVar
from dataclasses import dataclass
from functools import lru_cache
import hashlib
import json

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware

from backend import database

DENIED_MESSAGE = 'شما به این صفحه دسترسی ندارید. برای درخواست دسترسی، لطفاً یک تیکت پشتیبانی ثبت کنید.'
CURRENT = ContextVar('page_access_scope', default=None)
NO_STORE = {'Cache-Control':'private, no-store', 'Vary':'Cookie'}


def normalized(value):
    return ''.join(str(value or '').replace('ي','ی').replace('ى','ی').replace('ك','ک').replace('\u200c','').split())


@dataclass(frozen=True)
class Scope:
    user_id: int
    page_key: str
    version: int
    mode: str = 'all'
    province_ids: tuple = ()
    provinces: tuple = ()

    @property
    def selected(self):return self.mode == 'selected'

    @property
    def cache_key(self):
        value=json.dumps([self.user_id,self.page_key,self.version,self.mode,self.province_ids])
        return hashlib.sha256(value.encode()).hexdigest()

    def allows(self, province):
        return not self.selected or bool(province and normalized(province) in {normalized(p) for p in self.provinces})


def current():return CURRENT.get()


def deny(page_key, province=None):
    detail=dict(code='province_access_denied' if province else 'page_access_denied',message=DENIED_MESSAGE,
                page_key=page_key,ticket_category='access_request')
    if province:detail['province']=province
    raise HTTPException(403,detail=detail,headers=NO_STORE)


def require_province(province):
    scope=current()
    if scope and not scope.allows(province):deny(scope.page_key,province or 'unknown')


def province_catalog(conn):
    return database.fetchall_dicts(conn,'SELECT province_id,province_name FROM analytics.provinces WHERE is_national=0 ORDER BY province_name')


def enforced(conn):
    row=database.fetchone_dict(conn,"SELECT value FROM app.site_settings WHERE key='access_control_enforced'")
    # A missing deployment setting fails closed, never silently disables enforcement.
    return not row or row['value']!='false'


def scope_for(actor,page_key):
    if not actor or not actor.get('id'):raise HTTPException(401,detail='برای مشاهده این بخش وارد حساب شوید.',headers=NO_STORE)
    with database.db_connection() as conn:
        page=database.fetchone_dict(conn,'SELECT enabled FROM accounts.access_pages WHERE page_key=:page',{'page':page_key})
        if not page or not page['enabled']:deny(page_key)
        user=database.fetchone_dict(conn,'SELECT permissions_version,is_active,is_admin FROM accounts.users WHERE id=:id',{'id':actor['id']})
        if not user or not user['is_active']:raise HTTPException(401,detail='حساب فعال نیست.',headers=NO_STORE)
        base=dict(user_id=actor['id'],page_key=page_key,version=user['permissions_version'])
        if user['is_admin'] or not enforced(conn):return Scope(**base)
        grant=database.fetchone_dict(conn,'SELECT province_scope FROM accounts.user_page_access WHERE user_id=:id AND page_key=:page',{'id':actor['id'],'page':page_key})
        if not grant:deny(page_key)
        if grant['province_scope']=='all':return Scope(**base)
        provinces=database.fetchall_dicts(conn,'''SELECT p.province_id,p.province_name FROM accounts.user_page_provinces g
          JOIN analytics.provinces p USING(province_id) WHERE g.user_id=:id AND g.page_key=:page AND p.is_national=0 ORDER BY p.province_id''',{'id':actor['id'],'page':page_key})
        if not provinces:deny(page_key)
        return Scope(**base,mode='selected',province_ids=tuple(p['province_id'] for p in provinces),provinces=tuple(p['province_name'] for p in provinces))


# Request and grant forms share the same catalog. Existing restricted grants
# are still enforced by scope_for until explicitly changed by an administrator.
ACCESS_CATALOG = """
    SELECT page_key, title, entry_path, enabled, sort_order,
           supports_provinces AND page_key <> 'surveys' AS supports_provinces
    FROM accounts.access_pages
    WHERE enabled AND page_key <> 'typologies'
    ORDER BY sort_order, page_key
"""


def capabilities(actor=None):
    with database.db_connection() as conn:
        pages=database.fetchall_dicts(conn,ACCESS_CATALOG)
        enabled=enforced(conn)
        catalog=province_catalog(conn)
        user=database.fetchone_dict(conn,'SELECT is_active,is_admin,permissions_version FROM accounts.users WHERE id=:id',{'id':actor['id']}) if actor else None
        grants=database.fetchall_dicts(conn,'SELECT page_key,province_scope FROM accounts.user_page_access WHERE user_id=:id',{'id':actor['id']}) if user and user['is_active'] else []
        rows=database.fetchall_dicts(conn,'SELECT page_key,province_id FROM accounts.user_page_provinces WHERE user_id=:id',{'id':actor['id']}) if user and user['is_active'] else []
    result=[];grants={g['page_key']:g for g in grants}
    for page in pages:
        ids=[r['province_id'] for r in rows if r['page_key']==page['page_key']]
        grant=grants.get(page['page_key']);unlimited=bool(user and user['is_active'] and (user['is_admin'] or not enabled))
        mode='all' if unlimited else grant['province_scope'] if grant else 'selected'
        allowed=bool(page['enabled'] and user and user['is_active'] and (unlimited or (grant and (mode=='all' or ids))))
        result.append({**page,'allowed':allowed,'province_scope':mode,'province_ids':ids,
            'provinces':[p['province_name'] for p in catalog if p['province_id'] in ids] if mode=='selected' else []})
    return dict(enforced=enabled,pages=result,provinces=catalog,version=user['permissions_version'] if user else None)


def module_key(module):
    kind=module.get('kind')
    if kind=='monitor':return 'dashboards'
    if kind in ('statistics','locations'):return kind
    name=normalized(module.get('module_name','')).lower()
    for words,key in [(('پیمایش','survey'),'surveys'),(('کنشگر','actor'),'actors'),(('نمایه','profile'),'profiles'),(('گونه','typolog'),'typologies')]:
        if any(word in name for word in words):return key
    return None


def route_page(path):
    if path=='/api/account/contributions':return 'locations'
    if path=='/api/explorer/init':return None
    for prefix,page in [('/api/statistics/','statistics'),('/api/explorer/','dashboards'),('/api/bubble/','dashboards'),
                        ('/api/poi-explore/','locations'),('/api/surveys/','surveys'),('/api/actors/','actors'),
                        ('/api/profiles/','profiles'),('/api/typologies/','typologies')]:
        if path.startswith(prefix):return page
    return None


class AccessMiddleware(BaseHTTPMiddleware):
    async def dispatch(self,request,call_next):
        page=route_page(request.url.path)
        if not page or request.method=='OPTIONS':return await call_next(request)
        from backend.membership import SESSION_COOKIE,profile_from_session_token
        actor=await run_in_threadpool(profile_from_session_token,request.cookies.get(SESSION_COOKIE) or '')
        try:scope=await run_in_threadpool(scope_for,actor,page)
        except HTTPException as error:return JSONResponse({'detail':error.detail},status_code=error.status_code,headers=NO_STORE)
        request.state.access_scope=scope
        token=CURRENT.set(scope)
        try:
            response=await call_next(request)
            response.headers.update(NO_STORE)
            response.headers['X-Access-Version']=str(scope.version)
            return response
        finally:CURRENT.reset(token)


def sql_provinces(column,params):
    scope=current()
    if not scope or not scope.selected:return 'TRUE'
    params['access_provinces']=[normalized(p) for p in scope.provinces]
    # column is always an application-owned SQL expression, never request text.
    return f"translate(translate(regexp_replace(COALESCE({column},''),'[[:space:]‌]+','','g'),'يى','یی'),'ك','ک') = ANY(:access_provinces)"


def sa_provinces(column):
    from sqlalchemy import func,true
    scope=current()
    if not scope or not scope.selected:return true()
    return func.translate(func.translate(func.regexp_replace(func.coalesce(column,''),'[[:space:]‌]+','','g'),'يى','یی'),'ك','ک').in_([normalized(p) for p in scope.provinces])


@lru_cache(maxsize=8)
def _geographic_index(level,modified):
    from backend.statistics_map import boundaries,clean_name,canonical_code
    by_code={};by_name={}
    for feature in boundaries(level):
        p=feature['properties'];province=p['name'] if level=='province' else p.get('province_name')
        if not province or (level!='province' and not p.get('province_code')):continue
        identity=(normalized(province),p['kind'])
        if p.get('code'):by_code.setdefault(canonical_code(p['code'],level),set()).add(identity)
        by_name.setdefault(clean_name(p['name']),set()).add(identity)
    return by_code,by_name


def statistics_geography(conn,definitions,levels):
    """Resolve dimension codes to possible provinces for the requested boundary levels."""
    from backend.statistics import GEO_KEYS,CITY_KEYS
    from backend.statistics_map import boundary_version,clean_name,canonical_code
    provinces={normalized(p['province_name']):str(p['province_id']) for p in province_catalog(conn)}
    mapping={key:{} for level in levels for key in GEO_KEYS[level]}
    for level in levels:
        keys=GEO_KEYS[level]
        by_code,by_name=_geographic_index(level,boundary_version(level))
        for definition in definitions:
            key=definition['dimension_name']
            if key not in keys:continue
            value=str(definition['dimension_value']);label=definition['dimension_key']
            codes=by_code.get(canonical_code(value,level),set());names=by_name.get(clean_name(label),set())
            candidates=(codes & names) or names or codes
            kind=('city' if key in CITY_KEYS else 'village') if level=='settlement' else level
            mapping[key][value]=sorted({provinces[p] for p,k in candidates if k==kind and p in provinces})
    return mapping


def statistics_predicate(conn,definitions,params,column='dim_cat_values'):
    scope=current()
    if not scope or not scope.selected:return 'TRUE'
    from backend.statistics import GEO_KEYS,national_codes
    mapping=statistics_geography(conn,definitions,GEO_KEYS)
    params.update(access_geography=json.dumps(mapping),access_totals=json.dumps(national_codes(definitions)),access_province_ids=list(scope.province_ids))
    return f'accounts.resolve_scope_province({column},CAST(:access_geography AS jsonb),CAST(:access_totals AS jsonb)) = ANY(:access_province_ids)'


