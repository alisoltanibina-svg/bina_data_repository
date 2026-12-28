"""On-demand county layers for the provincial profile."""
import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response

from backend import access_control as access, database
from backend.statistics import (ALL_GEO_KEYS, BASE_WHERE, COUNTY_KEYS, PROVINCE_KEYS,
                                TOTAL_LABELS, level_sql, national_codes, parse_filters)
from backend.statistics_map import boundaries, map_observations, protect_geographic_names
from backend.statistics_routes import MAX_MAP_OBSERVATIONS

router = APIRouter(prefix="/api/profiles", tags=["profiles"])


def _features(name):
    profile = access.current()
    if not profile or profile.page_key != "profiles":
        access.deny("profiles")
    access.require_province(name)
    key = access.normalized(name)
    features = [f for f in boundaries("county")
                if access.normalized(f["properties"]["province_name"]) == key]
    if not features:
        raise HTTPException(404, "مرز شهرستان‌های این استان در دسترس نیست.")
    return features


def _statistics_allowed(name):
    profile = access.current()
    try:
        statistics = access.scope_for({"id": profile.user_id}, "statistics")
    except HTTPException as error:
        if error.status_code != 403:
            raise
        return False
    return statistics.allows(name)


def _selection(conn, province, params):
    province_id = next((p["province_id"] for p in access.province_catalog(conn)
                        if access.normalized(p["province_name"]) == access.normalized(province)), None)
    if province_id is None:
        raise HTTPException(404, "استان یافت نشد.")
    # Below county level only total codes matter. Avoid transferring every village.
    definitions = protect_geographic_names(database.fetchall_dicts(conn, """
        SELECT dimension_name, dimension_value, dimension_key FROM analytics.dimensions
        WHERE dimension_name = ANY(:keys)
          AND (dimension_name = ANY(:levels) OR
               regexp_replace(translate(dimension_key, 'يك‌', 'یک'), '[[:space:]]', '', 'g') = ANY(:totals))
    """, {"keys": list(ALL_GEO_KEYS), "levels": list(PROVINCE_KEYS + COUNTY_KEYS),
          "totals": sorted(TOTAL_LABELS)}))
    mapping = access.statistics_geography(conn, definitions, ("province", "county"))
    # Use the existing JSONB GIN index to shortlist county codes before resolving
    # ambiguous names, geographic totals and any conflicting parent dimensions.
    codes = [json.dumps({key: code}) for key in COUNTY_KEYS
             for code, ids in mapping[key].items() if str(province_id) in ids]
    params.update(province_id=province_id, codes=codes, mapping=json.dumps(mapping),
                  national_codes=json.dumps(national_codes(definitions)), geographic=list(ALL_GEO_KEYS))
    where = f"""dim_cat_values @> ANY(CAST(:codes AS jsonb[]))
        AND ({level_sql()}) = 'county'
        AND accounts.resolve_scope_province(dim_cat_values, CAST(:mapping AS jsonb),
            CAST(:national_codes AS jsonb)) = :province_id"""
    return where, definitions


@router.get("/counties")
def counties(province: str = Query(min_length=1, max_length=100),
             part: Literal["all", "map", "series"] = "all"):
    features = _features(province)
    if part == "map":
        body = database.get_cache().get(
            "county-map:" + access.normalized(province),
            lambda: json.dumps({"features": features}, ensure_ascii=False, separators=(",", ":")).encode(),
            ttl_seconds=300)
        return Response(content=body, media_type="application/json", headers=access.NO_STORE)
    if part == "series":
        features = []
    if not _statistics_allowed(province):
        return {"features": features, "series": [], "allowed": False}
    # Recheck both grants on each request. Only the province's catalog is shared.
    series = database.get_cache().get("county-series:" + access.normalized(province),
                                      lambda: _series(province), ttl_seconds=300)
    return {"features": features, "series": series, "allowed": True}


def _series(province):
    params = {}
    with database.db_connection() as conn:
        where, _ = _selection(conn, province, params)
        series = database.fetchall_dicts(conn, f"""
            SELECT book, "table", stat_name, dim_cat_values - CAST(:geographic AS text[]) AS filters,
                   array_agg(DISTINCT year ORDER BY year DESC) AS years
            FROM statistics.stat_values
            WHERE {where} AND value IS NOT NULL
            GROUP BY book, "table", stat_name, dim_cat_values - CAST(:geographic AS text[])
            ORDER BY max(year) DESC, stat_name, book, "table", filters
            LIMIT {MAX_MAP_OBSERVATIONS + 1}
        """, params)
        if len(series) > MAX_MAP_OBSERVATIONS:
            raise HTTPException(422, "تعداد تفکیک‌ها بیش از حد مجاز است.")
        keys = sorted({key for row in series for key in row["filters"]})
        labels = {(r["dimension_name"], str(r["dimension_value"])): r["dimension_key"]
                  for r in database.fetchall_dicts(conn, """
                      SELECT dimension_name, dimension_value, dimension_key FROM analytics.dimensions
                      WHERE dimension_name = ANY(:keys)
                  """, {"keys": keys})} if keys else {}
    for row in series:
        row["label"] = " / ".join(str(labels.get((k, str(v)), v)) for k, v in sorted(row["filters"].items()))
    return series


@router.get("/county-values")
def county_values(province: str = Query(min_length=1, max_length=100),
                  book: str = Query(min_length=1, max_length=500),
                  table: str = Query(min_length=1, max_length=500),
                  stat_name: str = Query(min_length=1, max_length=500),
                  year: int = Query(ge=1, le=9999), filters: str = Query(default="{}", max_length=8000)):
    features = _features(province)
    if not _statistics_allowed(province):
        access.deny("statistics", province)
    try:
        selected = parse_filters(filters)
    except (TypeError, ValueError):
        raise HTTPException(422, "تفکیک نامعتبر است.") from None
    params = dict(book=book, table=table, stat_name=stat_name, year=year, filters=json.dumps(selected, sort_keys=True))
    key = "county-values:" + json.dumps([access.normalized(province), params])
    return database.get_cache().get(key, lambda: _values(province, features, params), ttl_seconds=300)


def _values(province, features, params):
    with database.db_connection() as conn:
        where, definitions = _selection(conn, province, params)
        rows = database.fetchall_dicts(conn, f"""
            SELECT dim_cat_values, value::text AS value FROM statistics.stat_values
            WHERE {BASE_WHERE} AND year=:year AND {where}
                AND (dim_cat_values - CAST(:geographic AS text[])) = CAST(:filters AS jsonb)
            LIMIT {MAX_MAP_OBSERVATIONS + 1}
        """, params)
    if len(rows) > MAX_MAP_OBSERVATIONS:
        raise HTTPException(422, "تعداد مقادیر بیش از حد مجاز است.")
    result = map_observations(rows, definitions, "county", features)
    return {"values": result["values"], "unmatched": result["unmatched"]}

