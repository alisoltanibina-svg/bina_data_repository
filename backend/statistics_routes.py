"""Authenticated, bounded yearbook read/export API."""
import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response

from backend import database
from backend import access_control as access
from backend.statistics import (BASE_WHERE, csv_text, level_sql, national_codes,
    parse_filters, selection_metadata, series_label)
from backend.statistics_map import boundary_config, boundaries, map_observations, protect_geographic_names

GeographicLevel = Literal['national', 'province', 'county', 'district', 'rural_district', 'settlement']
MAX_MAP_OBSERVATIONS = 100000


def build_router(require_user):
    router = APIRouter(prefix='/api/statistics', tags=['statistics'])

    def response(data):
        return JSONResponse(data, headers={'Cache-Control': 'private, no-store', 'Vary': 'Cookie'})

    def lookup(conn):
        return protect_geographic_names(database.fetchall_dicts(conn, 'SELECT dimension_name, dimension_value, dimension_key FROM analytics.dimensions'))

    @router.get('/boundaries')
    def boundary_catalog(request: Request):
        require_user(request)
        return response(boundary_config())

    @router.get('/geometry/{level}')
    def boundary_geometry(request: Request, level: GeographicLevel):
        """Serve the public geometry if the static host lacks a generated layer."""
        require_user(request)
        from backend.statistics_map import ROOT, ASSETS, boundary_version
        from scripts import statistics_layers
        version = boundary_version(level)
        if version is None:
            raise HTTPException(404, 'لایه نقشه در دسترس نیست.')
        path = ASSETS / (level + '.geojson')
        body = path.read_bytes() if path.is_file() else statistics_layers.development_layer(ROOT, level, version)
        return Response(body, media_type='application/geo+json', headers=access.NO_STORE)

    def require_selection(conn, params):
        if not database.fetchone_dict(conn, f'SELECT 1 FROM statistics.stat_books WHERE {BASE_WHERE}', params):
            raise HTTPException(404, 'آمار انتخاب‌شده یافت نشد.')

    @router.get('/catalog')
    def catalog(request: Request):
        require_user(request)
        with database.db_connection() as conn:
            params={'access_catalog_all':not (access.current() and access.current().selected)};predicate=access.statistics_predicate(conn,lookup(conn) if access.current() and access.current().selected else [],params,'v.dim_cat_values')
            rows = database.fetchall_dicts(conn, f'''SELECT b.book,b."table",b.stat_name FROM statistics.stat_books b
                WHERE (:access_catalog_all OR EXISTS(SELECT 1 FROM statistics.stat_values v WHERE v.book=b.book AND v."table"=b."table" AND v.stat_name=b.stat_name AND ({predicate})))
                ORDER BY b.book,b."table",b.stat_name''',params)
        return response({'items': rows})

    @router.get('/selection')
    def selection(request: Request, book: str = Query(min_length=1, max_length=500),
                  table: str = Query(min_length=1, max_length=500), stat_name: str = Query(min_length=1, max_length=500)):
        require_user(request)
        params = dict(book=book, table=table, stat_name=stat_name)
        with database.db_connection() as conn:
            require_selection(conn, params)
            definitions=lookup(conn);predicate=access.statistics_predicate(conn,definitions,params)
            rows = database.fetchall_dicts(conn, f'SELECT DISTINCT dim_cat_values FROM statistics.stat_values WHERE {BASE_WHERE} AND ({predicate}) LIMIT {MAX_MAP_OBSERVATIONS+1}', params)
            if len(rows) > MAX_MAP_OBSERVATIONS:
                raise HTTPException(422, 'تعداد ترکیب‌های این آمار بیش از حد مجاز است؛ داده را به جدول‌های کوچک‌تر تقسیم کنید.')
            years = [r['year'] for r in database.fetchall_dicts(conn,
                f'SELECT DISTINCT year FROM statistics.stat_values WHERE {BASE_WHERE} AND ({predicate}) ORDER BY year', params)]
            return response(dict(years=years, **selection_metadata(rows, definitions)))

    def query_selection(conn, book, table, stat_name, level, year_from, year_to, filters):
        params = dict(book=book, table=table, stat_name=stat_name)
        require_selection(conn, params)
        definitions = lookup(conn)
        if access.current() and access.current().selected and level=='national':access.deny('statistics','national')
        try:
            selected = parse_filters(filters)
        except (ValueError, TypeError):
            raise HTTPException(422, 'فیلترهای انتخاب‌شده معتبر نیستند.') from None
        known = {(r['dimension_name'], str(r['dimension_value'])) for r in definitions}
        if any((key, value) not in known for key, value in selected.items()):
            raise HTTPException(422, 'کد تفکیک در تعاریف ابعاد وجود ندارد.')
        if year_from is not None and year_to is not None and year_from > year_to:
            raise HTTPException(422, 'سال آغاز باید پیش از سال پایان باشد.')
        params.update(level=level, year_from=year_from, year_to=year_to,
            filters=json.dumps(selected), national_codes=json.dumps(national_codes(definitions)))
        province_where=access.statistics_predicate(conn,definitions,params)
        where = f'''{BASE_WHERE} AND ({level_sql()})=:level
            AND ({province_where})
            AND (:year_from IS NULL OR year >= CAST(:year_from AS integer))
            AND (:year_to IS NULL OR year <= CAST(:year_to AS integer))
            AND dim_cat_values @> CAST(:filters AS jsonb)'''
        # PostgreSQL needs explicit parameter types even when the value is null.
        where = where.replace(':year_from IS NULL', 'CAST(:year_from AS integer) IS NULL').replace(':year_to IS NULL', 'CAST(:year_to AS integer) IS NULL')
        return where, params, definitions

    @router.get('/data')
    def data(request: Request, book: str = Query(min_length=1, max_length=500),
             table: str = Query(min_length=1, max_length=500), stat_name: str = Query(min_length=1, max_length=500),
             level: GeographicLevel = 'national',
             year_from: int | None = Query(default=None, ge=1, le=9999),
             year_to: int | None = Query(default=None, ge=1, le=9999),
             filters: str = Query(default='{}', max_length=8000),
             offset: int = Query(default=0, ge=0, le=1000000), limit: int = Query(default=50, ge=1, le=100)):
        require_user(request)
        with database.db_connection() as conn:
            # Keep counts, series pages and values consistent during concurrent imports.
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
            where, params, definitions = query_selection(conn, book, table, stat_name, level, year_from, year_to, filters)
            params.update(offset=offset, limit=limit)
            summary = database.fetchone_dict(conn, f'''SELECT count(*) AS observations, count(DISTINCT dim_cat_values) AS series
                FROM statistics.stat_values WHERE {where}''', params)
            years = [r['year'] for r in database.fetchall_dicts(conn,
                f'SELECT DISTINCT year FROM statistics.stat_values WHERE {where} ORDER BY year', params)]
            rows = database.fetchall_dicts(conn, f'''WITH selected AS (
                SELECT dim_cat_values FROM statistics.stat_values WHERE {where}
                GROUP BY dim_cat_values ORDER BY dim_cat_values LIMIT :limit OFFSET :offset)
                SELECT v.dim_cat_values, v.year, v.value::text AS value FROM statistics.stat_values v JOIN selected s USING (dim_cat_values)
                WHERE {where} ORDER BY v.dim_cat_values, v.year''', params)
            series = {}
            for row in rows:
                dims = row['dim_cat_values']
                key = json.dumps(dims, sort_keys=True)
                item = series.setdefault(key, dict(label=series_label(dims, definitions), dim_cat_values=dims, values={}))
                item['values'][str(row['year'])] = row['value']
        return response(dict(series=list(series.values()), years=years, total_series=summary['series'],
            total_observations=summary['observations'], offset=offset, limit=limit, level=level))

    @router.get('/export')
    def export(request: Request, book: str = Query(min_length=1, max_length=500),
               table: str = Query(min_length=1, max_length=500), stat_name: str = Query(min_length=1, max_length=500),
               level: GeographicLevel = 'national',
               year_from: int | None = Query(default=None, ge=1, le=9999),
               year_to: int | None = Query(default=None, ge=1, le=9999), filters: str = Query(default='{}', max_length=8000)):
        require_user(request)
        with database.db_connection() as conn:
            where, params, definitions = query_selection(conn, book, table, stat_name, level, year_from, year_to, filters)
            rows = database.fetchall_dicts(conn, f'''SELECT book, "table", stat_name, year, value::text AS value, dim_cat_values
                FROM statistics.stat_values WHERE {where} ORDER BY dim_cat_values, year LIMIT 100001''', params)
            if len(rows) > 100000:
                raise HTTPException(413, 'برای دریافت فایل، بازه سال یا تفکیک‌ها را محدود کنید. حداکثر خروجی ۱۰۰٬۰۰۰ مشاهده است.')
        return Response(csv_text(rows, definitions), media_type='text/csv; charset=utf-8', headers={
            'Content-Disposition': 'attachment; filename="statistics.csv"', 'Cache-Control': 'private, no-store', 'Vary': 'Cookie'})

    @router.get('/map-data')
    def map_data(request: Request, book: str = Query(min_length=1,max_length=500),
                 table: str = Query(min_length=1,max_length=500), stat_name: str = Query(min_length=1,max_length=500),
                 level: GeographicLevel = 'national', year: int = Query(ge=1,le=9999),
                 filters: str = Query(default='{}',max_length=8000)):
        require_user(request)
        features=boundaries(level)
        with database.db_connection() as conn:
            where,params,definitions=query_selection(conn,book,table,stat_name,level,year,year,filters)
            rows=database.fetchall_dicts(conn,f'''SELECT dim_cat_values, value::text AS value
                FROM statistics.stat_values WHERE {where} ORDER BY dim_cat_values LIMIT {MAX_MAP_OBSERVATIONS+1}''',params)
            if len(rows)>MAX_MAP_OBSERVATIONS:
                raise HTTPException(422,'برای نمایش نقشه، تفکیک‌ها را محدود کنید. حداکثر ۱۰۰٬۰۰۰ مشاهده در یک سال قابل نمایش است.')
        result=map_observations(rows,definitions,level,features) if features else dict(
            values={},matched=0,ambiguous=0,unmatched=len(rows),unmatched_labels=[],observations=len(rows))
        return response(dict(**result,level=level,year=year,boundaries_available=bool(features)))

    return router
