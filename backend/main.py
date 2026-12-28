# File: backend/main.py
# Purpose: FastAPI backend that serves data for the dashboard frontend.
#   Provides endpoints for atlas initialization, explorer data, and bubble chart data.
# Notes: Atlas map snapshots come from the latest year of trend_score per topic.
#   Province population comes from province_pop (latest year per province).
#   Static files: HTML/JS/CSS, assets/, and data/*.geojson only — not source, git, or env.
#   Public deploy: DATABASE_URL (required PostgreSQL), CORS_ORIGINS, optional
#   THREAD_POOL_SIZE, and RATE_LIMIT_* (see backend/ratelimit.py).

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import random
import secrets
import time
from contextlib import asynccontextmanager, suppress

from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from scripts import statistics_layers
from pydantic import Field
from backend.input_security import InputBody, InputSecurityMiddleware
from backend.ticket_attachments import cleanup_attachments
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask
from starlette.middleware.base import BaseHTTPMiddleware

from backend.explorer_dimensions import catalog_sql, monitor_module, pack_scores, resolve_module_mapping, location_module, statistics_module

from backend.database import (
    NATIONAL_NAME,
    check_connection,
    db_connection,
    dispose_engine,
    fetch_latest_province_pop,
    fetchall_dicts,
    fetchone_dict,
    get_cache,
    list_dashboard_provinces,
    normalize_fa_name,
    resolve_catalog_name,
)
from backend.membership import (
    SESSION_COOKIE,
    SESSION_DAYS,
    MembershipError,
    approve_registration,
    authenticate,
    avatar_download,
    avatars_archive,
    clear_user_avatar,
    cleanup_expired_sessions,
    delete_session_token,
    delete_user_account,
    get_user_for_admin,
    list_registration_requests,
    list_users_for_admin,
    lookup_auth_gate,
    ops_overview,
    requests_xlsx_bytes,
    set_registration_open,
    set_user_active,
    profile_from_session_token,
    register_after_otp,
    reject_registration,
    repair_approved_user_hashes,
    reset_password_after_otp,
    seed_admin,
    set_user_avatar,
    update_own_profile,
)
from backend.otp import cleanup_expired_challenges as cleanup_expired_otp_challenges, send_otp, verify_otp
from backend.ratelimit import RateLimitMiddleware
from backend.settings import get_settings
from backend import access_control as access
from backend.maintenance import MaintenanceMiddleware, maintenance_enabled, set_maintenance
from backend.captcha import (
    CaptchaError,
    CaptchaRateLimit,
    captcha_image,
    cleanup_expired_challenges,
    issue_challenge,
    verify_challenge,
)

log = logging.getLogger("backend.main")

JSON_MEDIA = "application/json"
# Data and assets change rarely. Browsers may reuse copies:
#   API JSON     — 1 hour fresh, then stale-while-revalidate for 7 days
#   HTML / JS / CSS / GeoJSON — always revalidate (small); 304 if unchanged
#   images / fonts            — 7 days, then SWR 30 days
# Hard refresh (Ctrl+F5) still bypasses this.
_API_CACHE_CONTROL = (
    "public, max-age=3600, stale-while-revalidate=604800, stale-if-error=86400"
)
_CACHE_HEADERS = {
    "Cache-Control": _API_CACHE_CONTROL,
    "Vary": "Accept-Encoding",
}
_PRIVATE_CACHE_HEADERS = {
    "Cache-Control": _API_CACHE_CONTROL.replace("public,", "private,", 1),
    "Vary": "Accept-Encoding, Cookie",
}

_HTML_CACHE_CONTROL = "public, max-age=0, must-revalidate"
_MEDIA_CACHE_CONTROL = "public, max-age=604800, stale-while-revalidate=2592000"
_IMMUTABLE_STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable"

_MEDIA_SUFFIXES = {
    ".webp",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".ico",
    ".woff",
    ".woff2",
    ".ttf",
    ".geojson",
}
_CODE_SUFFIXES = {".js", ".css"}
_HTML_SUFFIXES = {".html", ""}
_PUBLIC_ROOT_SUFFIXES = _HTML_SUFFIXES | _CODE_SUFFIXES
_PUBLIC_ROOT_NAMES = {"webmanifest.json", "release.json", "maintenance.html"}
_PUBLIC_ASSET_SUFFIXES = _MEDIA_SUFFIXES | _CODE_SUFFIXES
_BLOCKED_SUFFIXES = {
    ".db",
    ".sqlite",
    ".sqlite3",
    ".py",
    ".pyc",
    ".pyo",
    ".pyd",
    ".bat",
    ".md",
    ".env",
}
_BLOCKED_DIR_PREFIXES = (
    "backend/",
    ".git/",
    ".vscode/",
    "__pycache__/",
)
_BLOCKED_NAMES = {
    ".gitignore",
    ".gitconfig",
    ".env",
    "uvicorn.bat",
}


def _normalized_static_path(path: str) -> str | None:
    """Return a slash-normalized relative path, or None if it escapes the root."""
    relative = (path or "").split("?", 1)[0].replace("\\", "/").lstrip("/")
    parts: list[str] = []
    for part in relative.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            return None
        parts.append(part)
    return "/".join(parts)


def _static_is_public(path: str) -> bool:
    """Pages, assets, and GeoJSON only. Database, source, and git stay private."""
    relative = _normalized_static_path(path)
    if relative is None:
        return False
    if not relative:
        return True

    lower = relative.lower()
    if lower == 'assets/images/places' or lower.startswith('assets/images/places/'):
        return False  # Place photos are served by the permission-checked API.
    name = Path(lower).name
    suffix = Path(lower).suffix

    if any(lower == prefix.rstrip("/") or lower.startswith(prefix) for prefix in _BLOCKED_DIR_PREFIXES):
        return False
    if name in _BLOCKED_NAMES or name.startswith("benchmark_"):
        return False
    if suffix in _BLOCKED_SUFFIXES:
        return False
    if ".db-" in lower or lower.endswith(("-wal", "-shm", "-journal")):
        return False

    if lower.startswith("data/"):
        return lower in ('data/iran.geojson','data/iran-context.geojson')
    if lower.startswith("assets/"):
        return suffix in _PUBLIC_ASSET_SUFFIXES
    if lower.startswith("html/"):
        return suffix == ".html"
    if lower.startswith("css/"):
        return suffix == ".css"
    if lower.startswith("js/"):
        return suffix == ".js"
    return "/" not in lower and (suffix in _PUBLIC_ROOT_SUFFIXES or name in _PUBLIC_ROOT_NAMES)


def _static_cache_control(path: str) -> str:
    relative = _normalized_static_path(path) or ""
    suffix = Path(relative).suffix.lower() if relative else ".html"
    if suffix in _HTML_SUFFIXES or suffix in _CODE_SUFFIXES or suffix == ".geojson":
        return _HTML_CACHE_CONTROL
    if suffix in _MEDIA_SUFFIXES:
        return _MEDIA_CACHE_CONTROL
    return _HTML_CACHE_CONTROL


class CachedStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        if _normalized_static_path(path) in {
            "bubble-chart", "bubble-chart.html", "html/bubble-chart", "html/bubble-chart.html",
        }:
            return RedirectResponse("/html/explorer.html", status_code=308, headers={"Cache-Control": "no-store"})
        # Preserve Nginx's former $uri.html fallback now that page navigation
        # passes through the backend maintenance gate.
        relative = _normalized_static_path(path) or ""
        if relative and not Path(relative).suffix and _static_is_public(relative + ".html"):
            candidate = Path(self.directory) / (relative + ".html")
            if candidate.is_file():
                path = relative + ".html"
        if not _static_is_public(path):
            return Response(status_code=404, content="Not Found")
        level = statistics_layers.PUBLIC_LAYERS.get(relative)
        if level and Path(self.directory) == _PROJECT_ROOT and not (_PROJECT_ROOT / relative).is_file():
            if scope["method"] not in ("GET", "HEAD"):
                return Response(status_code=405)
            version = statistics_layers.version(_PROJECT_ROOT, level)
            body = await asyncio.to_thread(statistics_layers.development_layer, _PROJECT_ROOT, level, version)
            response = Response(body if scope["method"] == "GET" else b"", media_type="application/geo+json",
                                headers={"Content-Length": str(len(body))})
        else:
            response = await super().get_response(path, scope)
        if response.status_code in (200, 304):
            query = scope.get("query_string", b"").decode("ascii", "ignore")
            versioned = any(
                part.startswith("v=")
                and len(part) == 14
                and all(char in "0123456789abcdef" for char in part[2:].lower())
                for part in query.split("&")
            )
            response.headers["Cache-Control"] = (
                _IMMUTABLE_STATIC_CACHE_CONTROL if versioned else _static_cache_control(path)
            )
        return response


def _json_bytes(payload: object) -> bytes:
    return json.dumps(
        payload,
        ensure_ascii=False,
        allow_nan=False,
        separators=(",", ":"),
    ).encode("utf-8")


def _name_key(*parts: str) -> str:
    return "::".join(normalize_fa_name(part) or (part or "").strip() for part in parts)


def _etag_for(key: str, ttl_seconds: float | None = None) -> str:
    mtime, size = get_cache().fingerprint()
    cache_window = int(time.monotonic() // ttl_seconds) if ttl_seconds is not None else ""
    digest = hashlib.sha1(f"{mtime}:{size}:{cache_window}:{key}".encode("utf-8")).hexdigest()
    return f'"{digest}"'

def _cached_json(
    key: str,
    factory,
    request: Request | None = None,
    *,
    ttl_seconds: float | None = None,
    private: bool = False,
) -> Response:
    scope=access.current()
    if scope:
        key += '::access::'+scope.cache_key
    headers = _PRIVATE_CACHE_HEADERS if private else _CACHE_HEADERS
    if scope:headers=access.NO_STORE
    etag = _etag_for(key, ttl_seconds)
    if request is not None:
        incoming = request.headers.get("if-none-match", "").strip()
        if incoming == etag or incoming == f"W/{etag}":
            return Response(status_code=304, headers={"ETag": etag, **headers})
    body = get_cache().get(key, lambda: _json_bytes(factory()), ttl_seconds=ttl_seconds)
    return Response(
        content=body,
        media_type=JSON_MEDIA,
        headers={"ETag": etag, **headers},
    )

def _thread_pool_size() -> int:
    raw = os.environ.get("THREAD_POOL_SIZE", "256")
    try:
        size = int(raw)
    except ValueError:
        size = 256
    return max(32, min(size, 1024))


_PRODUCTION_ORIGIN = "https://app.rasadbina.ir"


def _cors_origins() -> list[str]:
    raw = get_settings().cors_origins.strip()
    if raw:
        return [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return [_PRODUCTION_ORIGIN]


def _expand_thread_pool(size: int | None = None) -> None:
    try:
        import anyio

        anyio.to_thread.current_default_thread_limiter().total_tokens = size or _thread_pool_size()
    except Exception:
        pass


def _warm_cache() -> None:
    cache = get_cache()
    cache.get("topics-min", _compute_topics_min)
    cache.get("trend-provinces", _compute_trend_provinces)
    cache.get("indicator-names", _compute_indicator_names)
    cache.get("subtopic-names", _compute_subtopic_names)
    cache.get("init-atlas", lambda: _json_bytes(_compute_atlas()))
    # A catalog mapping error must not take authentication and other modules offline.
    # Store Python catalog objects separately from serialized API response bytes.
    try:
        cache.get("explorer-catalog-v4", _compute_explorer_init)
    except HTTPException as exc:
        if exc.status_code != 503:
            raise
        log.warning("Explorer catalog warm-up skipped: %s", exc.detail)
    cache.get("race-indicators", _compute_race_indicator_names)


def bootstrap() -> None:
    check_connection()
    repair_approved_user_hashes()
    seed_admin()
    _warm_cache()


def _cleanup_security_data() -> None:
    for cleanup in (
        cleanup_expired_challenges,
        cleanup_expired_sessions,
        cleanup_expired_otp_challenges,
    ):
        try:
            cleanup()
        except Exception:
            log.exception("security data cleanup failed: %s", cleanup.__name__)


async def _attachment_cleanup_loop():
    while True:
        try:
            await asyncio.to_thread(cleanup_attachments)
        except Exception:
            log.exception("ticket attachment cleanup failed")
        await asyncio.sleep(24 * 60 * 60)

async def _security_data_cleanup_loop(interval_seconds: int) -> None:
    while True:
        await asyncio.sleep(interval_seconds)
        await asyncio.to_thread(_cleanup_security_data)

@asynccontextmanager
async def lifespan(app: FastAPI):
    _expand_thread_pool()
    bootstrap()
    settings = get_settings()
    await asyncio.to_thread(_cleanup_security_data)
    cleanup_task = asyncio.create_task(
        _security_data_cleanup_loop(settings.captcha_cleanup_interval_seconds)
    )
    attachment_cleanup_task = asyncio.create_task(_attachment_cleanup_loop())
    try:
        yield
    finally:
        attachment_cleanup_task.cancel()
        with suppress(asyncio.CancelledError):
            await attachment_cleanup_task
        cleanup_task.cancel()
        with suppress(asyncio.CancelledError):
            await cleanup_task
        dispose_engine()


app = FastAPI(
    title="دیده‌بان فرهنگ",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.get("/healthz", include_in_schema=False)
def health_check():
    """Liveness endpoint for the reverse proxy and external monitoring."""
    return Response(status_code=204, headers={"Cache-Control": "no-store"})

_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Content-Security-Policy": "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
}


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        request.state.request_id = secrets.token_hex(8)
        response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        if request.url.path.startswith(("/api/auth/", "/api/support/", "/api/admin/", "/api/account/")) or (request.url.path.startswith("/api/") and response.status_code >= 400):
            response.headers["Cache-Control"] = "no-store"
        for name, value in _SECURITY_HEADERS.items():
            response.headers.setdefault(name, value)
        if request.url.scheme == "https":
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
        return response


# Rate rejection runs before body parsing; every response still gets CORS/security headers.
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_STATIC_ROOT = Path(os.getenv("STATIC_ROOT", str(_PROJECT_ROOT))).resolve()
app.add_middleware(InputSecurityMiddleware, allowed_origins=_cors_origins())
app.add_middleware(MaintenanceMiddleware, static_root=_STATIC_ROOT)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(CORSMiddleware, allow_origins=_cors_origins(), allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Protection", "X-Upload-Filename", "X-Ticket-Reference"],
    expose_headers=["X-Request-ID", "Retry-After", "X-Access-Version"])

app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(access.AccessMiddleware)
app.add_middleware(SecurityHeadersMiddleware)


def _round_field(rows: list[dict], field: str) -> None:
    for row in rows:
        if row.get(field) is not None:
            row[field] = round(float(row[field]), 2)


def _compute_atlas() -> dict:
    """Latest-year scores for map coloring, plus topics and population. History is on demand."""
    with db_connection() as conn:
        topics = fetchall_dicts(
            conn,
            "SELECT topic_name, topic_description, lower_color, upper_color, master_color "
            "FROM analytics.topics ORDER BY id",
        )
        trend_score = fetchall_dicts(
            conn,
            "SELECT t.province_name, t.year, t.topic_name, t.index_score, t.province_rank "
            "FROM analytics.trend_score t "
            "INNER JOIN ("
            "    SELECT topic_name, MAX(year) AS year FROM analytics.trend_score GROUP BY topic_name"
            ") latest ON t.topic_name = latest.topic_name AND t.year = latest.year "
            "WHERE t.province_name != :national "
            "ORDER BY t.topic_name, t.province_name",
            {"national": NATIONAL_NAME},
        )
        province_pop = fetch_latest_province_pop(conn)
    _round_field(trend_score, "index_score")
    return {
        "topics": topics,
        "trend_score": trend_score,
        "province_pop": province_pop,
    }


@app.get("/api/maps/config")
def get_map_config(engine: Literal["leaflet", "vector"] = "leaflet"):
    """Browser-visible Neshan web key; restrict its allowed domains in Neshan."""
    settings = get_settings()
    key = settings.neshan_map_api_key.get_secret_value().strip()
    if engine == "vector":
        key = settings.neshan_vector_map_api_key.get_secret_value().strip() or key
    headers = {"Cache-Control": "no-store"}
    if not key:
        return JSONResponse(
            status_code=503,
            content={"detail": "Map service is not configured."},
            headers=headers,
        )
    return JSONResponse(content={"key": key, "maptype": "dreamy"}, headers=headers)


@app.get("/api/reports")
def get_reports(response: Response):
    """Public research publications, newest first."""
    with db_connection() as conn:
        reports = fetchall_dicts(
            conn,
            "SELECT book_id, title, author, date, cover_url, summary "
            "FROM introduction.books ORDER BY date DESC NULLS LAST, book_id DESC",
        )
    response.headers["Cache-Control"] = "public, max-age=60"
    return {"reports": reports}


def _profile_map_names():
    geo = json.loads((_PROJECT_ROOT / "data/iran.geojson").read_bytes())
    names = (feature["properties"]["ProvincNam"] for feature in geo["features"])
    return {access.normalized(name): name for name in names}


@app.get("/api/profiles/population")
def profile_population_response():
    scope = access.current()
    if not scope or scope.page_key != "profiles":
        access.deny("profiles")
    # Match the SQL filter exactly so accounts with identical grants can share
    # the encoded payload. The middleware checks the current grants on every hit.
    names = sorted(access.normalized(name) for name in scope.provinces) if scope.selected else None
    key = "profile-population:" + json.dumps(names)
    body = get_cache().get(key, lambda: _json_bytes(population_profiles()), ttl_seconds=300)
    return Response(content=body, media_type=JSON_MEDIA, headers=access.NO_STORE)


def population_profiles():
    """Population in persons and five-year age bands in thousands, within the viewer's scope."""
    scope = access.current()
    if not scope or scope.page_key != "profiles":
        access.deny("profiles")
    params = {}
    allowed = access.sql_provinces("province_name", params)
    with db_connection() as conn:
        totals = fetchall_dicts(conn, f"""
            SELECT province_name, year, province_pop
            FROM analytics.province_pop
            WHERE ({allowed}) AND province_name IS NOT NULL
                AND year IS NOT NULL AND province_pop IS NOT NULL
            ORDER BY year DESC
        """, params)
        bands = fetchall_dicts(conn, f"""
            SELECT province_name, year, age, male, female, urban, rural
            FROM analytics.pyramid WHERE ({allowed}) ORDER BY year, age
        """, params)

    # Keep the two series independent. Their year ranges and rounding differ.
    regions = {}

    def region(name):
        key = access.normalized(name)
        return regions.setdefault(key, {"name": name, "population": {}, "pyramid": {}})

    for row in totals:
        region(row["province_name"])["population"][row["year"]] = round(row["province_pop"])
    for row in bands:
        years = region(row["province_name"])["pyramid"]
        years.setdefault(row["year"], []).append([
            row["age"], row["male"], row["female"], row["urban"], row["rural"]
        ])
    names = get_cache().get("profile-map-names", _profile_map_names)
    return {
        "map_names": {key: names[key] for key in regions if key in names},
        "national": NATIONAL_NAME,
        "province_scope": scope.mode,
        "regions": regions,
    }


@app.get("/api/init-atlas")
def get_atlas_data(request: Request):
    """Atlas bootstrap: topics, latest map scores, latest population."""
    return _cached_json("init-atlas", _compute_atlas, request)


def _compute_atlas_trend(province: str, topic: str) -> dict:
    provinces = get_cache().get("trend-provinces", _compute_trend_provinces)
    topic_canon = resolve_catalog_name(topic, _topic_names()) or (topic or "").strip()
    prov_canon = resolve_catalog_name(province, provinces) or (province or "").strip()
    if not topic_canon or not prov_canon:
        return {"province_name": prov_canon, "topic_name": topic_canon, "series": []}
    with db_connection() as conn:
        series = fetchall_dicts(
            conn,
            "SELECT year, index_score FROM analytics.trend_score "
            "WHERE province_name = :province AND topic_name = :topic ORDER BY year",
            {"province": prov_canon, "topic": topic_canon},
        )
    _round_field(series, "index_score")
    return {"province_name": prov_canon, "topic_name": topic_canon, "series": series}


@app.get("/api/atlas/trend")
def get_atlas_trend(province: str, topic: str, request: Request):
    """Full year series for one province and topic (right-panel trend chart)."""
    provinces = get_cache().get("trend-provinces", _compute_trend_provinces)
    topic_canon = resolve_catalog_name(topic, _topic_names())
    province_canon = resolve_catalog_name(province, provinces)
    if not topic_canon or not province_canon:
        raise HTTPException(status_code=404, detail="موضوع یا استان یافت نشد")
    return _cached_json(
        f"atlas-trend::{_name_key(province_canon, topic_canon)}",
        lambda: _compute_atlas_trend(province_canon, topic_canon),
        request,
        ttl_seconds=3600,
    )

_COMPREHENSIVE_TOPIC = "شاخص جامع فرهنگی اجتماعی"


def _compute_topic_trends() -> dict:
    # One cacheable set of public series keeps province changes local to the panel.
    scores = {}
    with db_connection() as conn:
        rows = conn.execute("""
            SELECT s.topic_name, s.province_name, s.year, s.index_score
            FROM analytics.trend_score s
            JOIN analytics.topics t ON t.topic_name = s.topic_name
            WHERE s.province_name != :national AND s.topic_name != :comprehensive
              AND s.year IS NOT NULL AND s.index_score IS NOT NULL
            ORDER BY s.topic_name, s.province_name, s.year
        """, {"national": NATIONAL_NAME, "comprehensive": _COMPREHENSIVE_TOPIC})
        for topic, province, year, score in rows:
            scores.setdefault(topic, {}).setdefault(province, {})[int(year)] = round(float(score), 2)
    return {"scores": scores}


@app.get("/api/atlas/topic-trends")
def get_topic_trends(request: Request):
    return _cached_json("atlas-topic-trends", _compute_topic_trends, request, ttl_seconds=3600)


def _compute_status_matrix(province: str) -> dict:
    # Each topic has its own reporting schedule. Use the last two provincial
    # observations and the latest published national score for that topic.
    with db_connection() as conn:
        points = fetchall_dicts(conn, """
            WITH ranked AS (
                SELECT province_name, topic_name, index_score,
                       ROW_NUMBER() OVER series AS position,
                       LEAD(index_score) OVER series AS previous_score
                FROM analytics.trend_score
                WHERE province_name IN (:province, :national)
                  AND topic_name != :comprehensive
                  AND year IS NOT NULL AND index_score IS NOT NULL
                WINDOW series AS (PARTITION BY province_name, topic_name ORDER BY year DESC)
            )
            SELECT p.topic_name AS topic, p.index_score - p.previous_score AS x,
                   p.index_score - n.index_score AS y, t.master_color AS color
            FROM ranked p
            JOIN ranked n ON n.topic_name = p.topic_name
            LEFT JOIN analytics.topics t ON t.topic_name = p.topic_name
            WHERE p.province_name = :province AND n.province_name = :national
              AND p.position = 1 AND n.position = 1 AND p.previous_score IS NOT NULL
            ORDER BY p.topic_name
        """, {"province": province, "national": NATIONAL_NAME, "comprehensive": _COMPREHENSIVE_TOPIC})
    _round_field(points, "x")
    _round_field(points, "y")
    return {"province_name": province, "points": points}


@app.get("/api/atlas/status-matrix")
def get_status_matrix(province: str, request: Request):
    provinces = get_cache().get("trend-provinces", _compute_trend_provinces)
    name = resolve_catalog_name(province, provinces)
    if not name:
        raise HTTPException(status_code=404, detail="استان یافت نشد")
    return _cached_json(
        f"atlas-matrix-components::{_name_key(name)}", lambda: _compute_status_matrix(name),
        request, ttl_seconds=3600,
    )


def _compute_explorer_init() -> dict:
    with db_connection() as conn:
        colors = fetchall_dicts(conn, "SELECT topic_name, upper_color, lower_color, master_color FROM analytics.topics ORDER BY id")
        # to_jsonb also accepts imported Module_name casing without interpolating it.
        modules = fetchall_dicts(conn, "SELECT to_jsonb(m) AS data FROM analytics.modules m")
        catalogs = []
        for item in modules:
            module = resolve_module_mapping({k.lower(): v for k, v in item['data'].items()})
            module['kind'] = 'statistics' if statistics_module(module) else 'locations' if location_module(module) else 'monitor' if monitor_module(module) else None
            module['active'] = module['kind'] is not None
            module['hierarchy'] = {}
            module['indicator_dimensions'] = {}
            if module['kind'] == 'monitor':
                ref = module['ref_table'].split('.')[-1]
                columns = [r['column_name'] for r in fetchall_dicts(conn,
                    "SELECT column_name FROM information_schema.columns WHERE table_schema='analytics' AND table_name=:table",
                    {'table': ref})]
                try:
                    rows = fetchall_dicts(conn, catalog_sql(module, columns))
                except ValueError as exc:
                    detail = f"Invalid Explorer module configuration ({module.get('module_name')}): {exc}"
                    raise HTTPException(status_code=503, detail=detail) from exc
                for row in rows:
                    t, sub, indicator = row['topic'], row['subtopic'], row['indicator']
                    if not t or not sub or not indicator:
                        continue
                    module['indicator_dimensions'][indicator] = row['filter']
                    items = module['hierarchy'].setdefault(t, {}).setdefault(sub, [])
                    if indicator not in items:
                        items.append(indicator)
            catalogs.append(module)
        hierarchy = next((m['hierarchy'] for m in catalogs if m['kind'] == 'monitor'), {})
    return {'colors': colors, 'hierarchy': hierarchy, 'provinces': [], 'modules': catalogs}


@app.get("/api/explorer/init")
def get_explorer_init(request: Request):
    profile=profile_from_session_token(request.cookies.get(SESSION_COOKIE) or '')
    capabilities=access.capabilities(profile)
    allowed={p['page_key']:p['allowed'] for p in capabilities['pages']}
    data={**get_cache().get('explorer-catalog-v4',_compute_explorer_init)}
    data['modules']=[{**module,'page_key':access.module_key(module),'access_allowed':allowed.get(access.module_key(module),False),
        'hierarchy':module['hierarchy'] if allowed.get(access.module_key(module),False) else {},
        'indicator_dimensions':module['indicator_dimensions'] if allowed.get(access.module_key(module),False) else {}}
        for module in data['modules']]
    data['hierarchy']=data['hierarchy'] if allowed.get('dashboards') else {}
    return JSONResponse(data,headers=access.NO_STORE)


def _compute_indicator_names() -> list[str]:
    with db_connection() as conn:
        return [
            row[0]
            for row in conn.execute(
                "SELECT DISTINCT indicator_name FROM analytics.kdescription ORDER BY indicator_name"
            )
        ]


def _compute_explorer_indicator(name: str) -> dict:
    with db_connection() as conn:
        scope_params={'name':name}
        scope_where=access.sql_provinces('province_name',scope_params)
        desc_row = fetchone_dict(conn,
            "SELECT description, source_name, measurement_unit, question, dimensions, index_include "
            "FROM analytics.kdescription WHERE indicator_name=:name ORDER BY id", {'name': name})
        scores = fetchall_dicts(conn,
            "SELECT province_name, dim_cat_values, year, value FROM analytics.kindicator_score "
            f"WHERE indicator_name=:name AND ({scope_where}) ORDER BY id", scope_params)
        lookup = fetchall_dicts(conn, "SELECT dimension_name, dimension_value, dimension_key FROM analytics.dimensions")
    try:
        catalog = get_cache().get('explorer-catalog-v4', _compute_explorer_init)
        declared = next((m['indicator_dimensions'][name] for m in catalog['modules']
                         if m['active'] and name in m.get('indicator_dimensions', {})),
                        (desc_row or {}).get('dimensions'))
        scores, filters = pack_scores(scores, declared, lookup)
    except ValueError as exc:
        raise HTTPException(status_code=503, detail="Invalid indicator dimension data") from exc
    latest = max((r['year'] for r in scores if r['year'] is not None), default=None)
    return {'description': desc_row, 'scores': scores, 'filters': filters,
            'province_scope':access.current().mode if access.current() else 'all',
            'latest_year': latest, 'latest_scores': [r for r in scores if r['year'] == latest]}


@app.get("/api/explorer/indicator")
def get_explorer_indicator(name: str, request: Request):
    """Fetches data only for the specifically clicked indicator."""
    _require_user(request)
    canon = resolve_catalog_name(name, get_cache().get("indicator-names", _compute_indicator_names))
    if not canon:
        raise HTTPException(status_code=404, detail="شاخص یافت نشد")
    return _cached_json(
        f"explorer-indicator-v2::{_name_key(canon)}",
        lambda: _compute_explorer_indicator(canon),
        request,
        ttl_seconds=3600,
        private=True,
    )

def _compute_subtopic_names() -> list[str]:
    with db_connection() as conn:
        return [
            row[0]
            for row in conn.execute(
                "SELECT DISTINCT subtopic_name FROM analytics.kdescription ORDER BY subtopic_name"
            )
        ]


def _topic_names() -> list[str]:
    return [row["topic_name"] for row in get_cache().get("topics-min", _compute_topics_min)]


def _compute_bubble_init(topic: str, subtopic: str) -> dict:
    topic_canon = resolve_catalog_name(topic, _topic_names()) or (topic or "").strip()
    sub_canon = resolve_catalog_name(
        subtopic, get_cache().get("subtopic-names", _compute_subtopic_names)
    ) or (subtopic or "").strip()
    with db_connection() as conn:
        scope_params={'topic':topic_canon,'subtopic':sub_canon}
        scope_where=access.sql_provinces('k.province_name',scope_params)
        color_row = fetchone_dict(
            conn,
            "SELECT upper_color, lower_color, master_color FROM analytics.topics WHERE topic_name = :topic",
            {"topic": topic_canon},
        )
        scores = fetchall_dicts(
            conn,
            "SELECT k.province_name, k.indicator_name, k.year, k.standard_value "
            "FROM analytics.kindicator_score k "
            f"WHERE k.topic_name = :topic AND k.subtopic_name = :subtopic AND ({scope_where}) AND k.year = ("
            "    SELECT MAX(k2.year) FROM analytics.kindicator_score k2 "
            "    WHERE k2.province_name = k.province_name "
            "      AND k2.indicator_name = k.indicator_name "
            "      AND k2.topic_name = k.topic_name "
            "      AND k2.subtopic_name = k.subtopic_name"
            ")",
            scope_params,
        )

    provinces = sorted({s["province_name"] for s in scores})
    indicators = sorted({s["indicator_name"] for s in scores})
    return {
        "colors": color_row,
        "provinces": provinces,
        "indicators": indicators,
        "scores": scores,
    }


@app.get("/api/bubble/init")
def get_bubble_init(request: Request, topic: str = "", subtopic: str = ""):
    """Fetches filtered data specifically for the dynamic bubble chart."""
    _require_user(request)
    topic_canon = resolve_catalog_name(topic, _topic_names())
    subtopic_canon = resolve_catalog_name(
        subtopic, get_cache().get("subtopic-names", _compute_subtopic_names)
    )
    if not topic_canon or not subtopic_canon:
        raise HTTPException(status_code=404, detail="موضوع یا زیرموضوع یافت نشد")
    return _cached_json(
        f"bubble-init::{_name_key(topic_canon, subtopic_canon)}",
        lambda: _compute_bubble_init(topic_canon, subtopic_canon),
        request,
        ttl_seconds=3600,
        private=True,
    )

def _compute_topics_min() -> list[dict]:
    with db_connection() as conn:
        return fetchall_dicts(
            conn,
            "SELECT topic_name, master_color FROM analytics.topics ORDER BY id",
        )


def _compute_trend_provinces() -> list[str]:
    with db_connection() as conn:
        return list_dashboard_provinces(conn)


def _compute_race_indicator_names() -> list[str]:
    """Indicators with a long enough non-national time series for the curtain race."""
    with db_connection() as conn:
        return [
            row[0]
            for row in conn.execute(
                "SELECT indicator_name FROM analytics.kindicator_score "
                "WHERE indicator_name IS NOT NULL AND TRIM(indicator_name) != '' "
                "AND province_name != :national AND value IS NOT NULL AND year IS NOT NULL "
                "GROUP BY indicator_name "
                "HAVING COUNT(DISTINCT year) > 15",
                {"national": NATIONAL_NAME},
            )
        ]


def _pack_curtain_race(conn, candidate: str) -> dict | None:
    years = [
        int(row[0])
        for row in conn.execute(
            "SELECT DISTINCT year FROM analytics.kindicator_score "
            "WHERE indicator_name = :indicator AND year IS NOT NULL ORDER BY year",
            {"indicator": candidate},
        )
    ]
    if len(years) <= 15:
        return None
    rows = fetchall_dicts(
        conn,
        "SELECT province_name, year, value FROM analytics.kindicator_score "
        "WHERE indicator_name = :indicator AND province_name != :national AND value IS NOT NULL "
        "ORDER BY year, province_name",
        {"indicator": candidate, "national": NATIONAL_NAME},
    )
    year_index = {year: idx for idx, year in enumerate(years)}
    series: dict[str, list] = {}
    for row in rows:
        prov = row.get("province_name")
        year = row.get("year")
        if not prov or year is None or year not in year_index:
            continue
        if prov not in series:
            series[prov] = [None] * len(years)
        try:
            series[prov][year_index[int(year)]] = round(float(row["value"]), 2)
        except (TypeError, ValueError):
            continue
    provinces = [name for name, values in series.items() if any(v is not None for v in values)]
    provinces.sort()
    if not provinces:
        return None
    topic_row = fetchone_dict(
        conn,
        "SELECT topic_name, subtopic_name FROM analytics.kindicator_score "
        "WHERE indicator_name = :indicator LIMIT 1",
        {"indicator": candidate},
    ) or {}
    colors = None
    if topic_row.get("topic_name"):
        colors = fetchone_dict(
            conn,
            "SELECT master_color, lower_color, upper_color FROM analytics.topics WHERE topic_name = :topic",
            {"topic": topic_row["topic_name"]},
        )
    return {
        "indicator_name": candidate,
        "topic_name": topic_row.get("topic_name") or "",
        "subtopic_name": topic_row.get("subtopic_name") or "",
        "master_color": (colors or {}).get("master_color"),
        "lower_color": (colors or {}).get("lower_color"),
        "upper_color": (colors or {}).get("upper_color"),
        "years": years,
        "provinces": provinces,
        "series": {name: series[name] for name in provinces},
    }


def _compute_curtain_race() -> dict:
    """Pick a random long-series indicator and pack the race payload."""
    names = get_cache().get("race-indicators", _compute_race_indicator_names)
    if not names:
        raise HTTPException(status_code=404, detail="شاخصی یافت نشد")
    order = list(names)
    random.shuffle(order)
    with db_connection() as conn:
        for candidate in order[:8]:
            packed = _pack_curtain_race(conn, candidate)
            if packed:
                return packed
    raise HTTPException(status_code=404, detail="شاخص معتبری یافت نشد")


@app.get("/api/curtain/race")
def get_curtain_race():
    """Random valid indicator series for the curtain racing-bar motion graphic."""
    return Response(
        content=_json_bytes(_compute_curtain_race()),
        media_type=JSON_MEDIA,
        headers={"Cache-Control": "no-store", "Vary": "Accept-Encoding"},
    )


class LoginBody(InputBody):
    phone: str = Field(min_length=1, max_length=16)
    password: str = Field(min_length=1, max_length=200)
    captcha_id: str = Field(min_length=1, max_length=64)
    captcha_answer: str = Field(min_length=1, max_length=16)

_AUTH_NO_STORE = {"Cache-Control": "no-store", "Vary": "Accept-Encoding"}
_LOGIN_FAIL = "شماره یا رمز نادرست است."


class CaptchaIssueBody(InputBody):
    phone: str = Field(min_length=1, max_length=16)
    purpose: str = Field(min_length=1, max_length=16)


@app.post("/api/auth/captcha")
def auth_captcha_issue(body: CaptchaIssueBody, request: Request):
    try:
        payload = issue_challenge(body.phone, body.purpose, request.client.host if request.client else "")
    except CaptchaRateLimit as err:
        raise HTTPException(status_code=429, detail={"code": "rate-limit", "message": "برای کد امنیتی تازه کمی صبر کنید.", "retry_after": err.retry_after}, headers={"Retry-After": str(err.retry_after)}) from err
    except CaptchaError as err:
        raise HTTPException(status_code=400, detail={"code": "captcha", "message": "دریافت کد امنیتی ممکن نشد. شماره و وضعیت حساب را بررسی کنید یا تیکت ثبت کنید."}) from err
    return JSONResponse(content=payload, headers=_AUTH_NO_STORE)

@app.get("/api/auth/captcha/{captcha_id}/image")
def auth_captcha_image(captcha_id: str):
    image = captcha_image(captcha_id)
    if image is None:
        raise HTTPException(status_code=404, detail="Not found")
    return Response(
        content=image,
        media_type="image/png",
        headers={"Cache-Control": "no-store, no-cache, max-age=0", "Pragma": "no-cache"},
    )

def _cookie_secure(request: Request) -> bool:
    # Uvicorn resolves the scheme using its trusted-proxy configuration. Never
    # let a client-supplied forwarding header downgrade an HTTPS session cookie.
    return request.url.scheme == "https"


def _set_session_cookie(response: JSONResponse, token: str, request: Request) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=SESSION_DAYS * 24 * 3600,
        httponly=True,
        secure=_cookie_secure(request),
        samesite="lax",
        path="/",
    )


class GateBody(InputBody):
    phone: str = Field(min_length=1, max_length=16)


@app.post("/api/auth/gate")
def auth_gate(body: GateBody):
    try:
        status = lookup_auth_gate(body.phone)
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content={"status": status}, headers=_AUTH_NO_STORE)

@app.post("/api/auth/login")
def auth_login(body: LoginBody, request: Request):
    if not verify_challenge(body.captcha_id, body.captcha_answer, body.phone, "login"):
        raise HTTPException(status_code=400, detail={"code": "captcha", "message": "کد امنیتی نادرست یا منقضی است. کد تازه را وارد کنید."})
    try:
        result = authenticate(body.phone, body.password)
    except MembershipError as error:
        _raise_membership(error)
    if result is None:
        raise HTTPException(status_code=401, detail={"code": "credentials", "message": "شماره یا رمز عبور درست نیست. شماره را بررسی کنید یا رمزتان را بازیابی کنید."})
    response = JSONResponse(content=result["profile"], headers=_AUTH_NO_STORE)
    _set_session_cookie(response, result["token"], request)
    return response


@app.post("/api/auth/logout")
def auth_logout(request: Request):
    delete_session_token(request.cookies.get(SESSION_COOKIE) or "")
    response = JSONResponse(content={"ok": True}, headers=_AUTH_NO_STORE)
    response.delete_cookie(
        SESSION_COOKIE,
        path="/",
        secure=_cookie_secure(request),
        samesite="lax",
    )
    return response


@app.get("/api/auth/session")
def auth_session(request: Request):
    """Return the current profile or null without treating guests as an error."""
    profile = profile_from_session_token(request.cookies.get(SESSION_COOKIE) or "")
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


@app.get("/api/auth/me")
def auth_me(request: Request):
    profile = profile_from_session_token(request.cookies.get(SESSION_COOKIE) or "")
    if profile is None:
        raise HTTPException(status_code=401, detail="وارد نشده‌اید.")
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


class RegisterBody(InputBody):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=1, max_length=16)
    role_title: str = Field(min_length=1, max_length=80)
    organization: str = Field(default="", max_length=120)
    password: str = Field(min_length=8, max_length=200)
    verification_token: str = Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]{43}$")


class RejectBody(InputBody):
    note: str = Field(default="", max_length=1000)


class RegistrationToggleBody(InputBody):
    open: bool = Field(strict=True)


class UserActiveBody(InputBody):
    active: bool = Field(strict=True)


class ProfileBody(InputBody):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)
    role_title: str = Field(default="", max_length=80)
    organization: str = Field(default="", max_length=120)
    birth_date: str = Field(default="", max_length=10)
    email: str = Field(default="", max_length=120)
    address: str = Field(default="", max_length=255)


_MEMBERSHIP_HTTP = {
    "sms-unavailable": 503,
    "first_name": 400,
    "last_name": 400,
    "phone": 400,
    "role": 400,
    "password": 400,
    "avatar": 400,
    "email": 400,
    "address": 400,
    "birth_date": 400,
    "otp": 400,
    "cooldown": 429,
    "rejected": 403,
    "closed": 403,
    "pending": 409,
    "exists": 409,
    "not-found": 404,
    "not-pending": 409,
    "forbidden": 403,
    "inactive": 403,
    "login-locked": 423,
    "ticket-not-found": 404,
    "ticket-closed": 409,
    "attachment-input": 400,
    "attachment-not-found": 404,
    "attachment-limit": 429,
    "support-input": 400,
    "reference-conflict": 409,
}


def _raise_membership(err: MembershipError) -> None:
    raise HTTPException(
        status_code=_MEMBERSHIP_HTTP.get(err.code, 400),
        detail={"code": err.code, "message": err.message, "retry_after": err.retry_after},
        headers={"Retry-After": str(err.retry_after)} if err.retry_after else None,
    )


def _require_user(request: Request) -> dict:
    profile = profile_from_session_token(request.cookies.get(SESSION_COOKIE) or "")
    if profile is None:
        raise HTTPException(status_code=401, detail="وارد نشده‌اید.")
    return profile


def _require_admin(request: Request) -> dict:
    profile = _require_user(request)
    if not profile.get("is_admin"):
        raise HTTPException(status_code=403, detail="این بخش فقط برای مدیر است.")
    return profile


class OtpSendBody(InputBody):
    phone: str = Field(min_length=1, max_length=16)
    purpose: str = Field(min_length=1, max_length=16)
    captcha_id: str = Field(default="", max_length=64)
    captcha_answer: str = Field(default="", max_length=16)

class OtpVerifyBody(InputBody):
    phone: str = Field(min_length=1, max_length=16)
    purpose: str = Field(min_length=1, max_length=16)
    code: str = Field(min_length=4, max_length=8)


class PasswordResetBody(InputBody):
    phone: str = Field(min_length=1, max_length=16)
    password: str = Field(min_length=8, max_length=200)
    verification_token: str = Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]{43}$")


@app.post("/api/auth/otp/send")
def auth_otp_send(body: OtpSendBody):
    if body.purpose in {"register", "reset"} and not verify_challenge(
        body.captcha_id, body.captcha_answer, body.phone, body.purpose
    ):
        raise HTTPException(status_code=400, detail={"code": "captcha", "message": "کد امنیتی نادرست یا منقضی است. کد تازه را وارد کنید."})
    try:
        payload = send_otp(body.phone, body.purpose)
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=payload, headers=_AUTH_NO_STORE)

@app.post("/api/auth/otp/verify")
def auth_otp_verify(body: OtpVerifyBody):
    try:
        payload = verify_otp(body.phone, body.purpose, body.code)
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=payload, headers=_AUTH_NO_STORE)


@app.post("/api/auth/register")
def auth_register(body: RegisterBody):
    try:
        row = register_after_otp(
            body.first_name,
            body.last_name,
            body.phone,
            body.role_title,
            body.organization,
            body.password,
            body.verification_token,
        )
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=row, status_code=201, headers=_AUTH_NO_STORE)


@app.post("/api/auth/password/reset")
def auth_password_reset(body: PasswordResetBody, request: Request):
    try:
        result = reset_password_after_otp(body.phone, body.password, body.verification_token)
    except MembershipError as err:
        _raise_membership(err)
    response = JSONResponse(content=result["profile"], headers=_AUTH_NO_STORE)
    _set_session_cookie(response, result["token"], request)
    return response


@app.get("/api/admin/requests")
def admin_list_requests(request: Request):
    _require_admin(request)
    return JSONResponse(content=list_registration_requests(), headers=_AUTH_NO_STORE)


@app.post("/api/admin/requests/{request_id}/approve")
def admin_approve_request(request_id: int, request: Request):
    admin = _require_admin(request)
    try:
        row = approve_registration(request_id, admin["id"])
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=row, headers=_AUTH_NO_STORE)


@app.post("/api/admin/requests/{request_id}/reject")
def admin_reject_request(request_id: int, request: Request, body: RejectBody | None = None):
    admin = _require_admin(request)
    payload = body or RejectBody()
    try:
        row = reject_registration(request_id, admin["id"], payload.note)
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=row, headers=_AUTH_NO_STORE)


@app.patch("/api/auth/profile")
def auth_update_profile(body: ProfileBody, request: Request):
    user = _require_user(request)
    try:
        profile = update_own_profile(
            user["id"],
            body.first_name,
            body.last_name,
            body.role_title,
            body.organization,
            body.birth_date,
            body.email,
            body.address,
        )
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


@app.post("/api/auth/profile/avatar")
async def auth_upload_avatar(request: Request, file: UploadFile = File(...)):
    user = _require_user(request)
    data = await file.read()
    try:
        profile = set_user_avatar(user["id"], data, user["id"], "self")
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


@app.delete("/api/auth/profile/avatar")
def auth_delete_avatar(request: Request):
    user = _require_user(request)
    try:
        profile = clear_user_avatar(user["id"], user["id"], "self")
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


@app.get("/api/admin/avatars/export")
def admin_export_avatars(request: Request):
    _require_admin(request)
    try:
        path, filename = avatars_archive()
    except MembershipError as err:
        _raise_membership(err)
    return FileResponse(
        path=str(path), media_type="application/zip", filename=filename,
        headers=_AUTH_NO_STORE,
        background=BackgroundTask(path.unlink, missing_ok=True),
    )


@app.get("/api/admin/users")
def admin_list_users(request: Request):
    _require_admin(request)
    return JSONResponse(content=list_users_for_admin(), headers=_AUTH_NO_STORE)


@app.get("/api/admin/users/{user_id}")
def admin_get_user(user_id: int, request: Request):
    _require_admin(request)
    try:
        payload = get_user_for_admin(user_id)
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=payload, headers=_AUTH_NO_STORE)


@app.get("/api/admin/users/{user_id}/avatar")
def admin_download_avatar(user_id: int, request: Request):
    _require_admin(request)
    try:
        path, filename = avatar_download(user_id)
    except MembershipError as err:
        _raise_membership(err)
    return FileResponse(
        path=str(path),
        media_type="image/webp",
        filename=filename,
        headers=_AUTH_NO_STORE,
    )


@app.delete("/api/admin/users/{user_id}")
def admin_delete_user(user_id: int, request: Request):
    admin = _require_admin(request)
    try:
        delete_user_account(user_id, admin["id"])
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content={"ok": True}, headers=_AUTH_NO_STORE)


@app.post("/api/admin/users/{user_id}/active")
def admin_set_user_active(user_id: int, body: UserActiveBody, request: Request):
    admin = _require_admin(request)
    try:
        profile = set_user_active(user_id, admin["id"], body.active)
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


@app.get("/api/admin/ops")
def admin_ops(request: Request):
    _require_admin(request)
    return JSONResponse(content={**ops_overview(), "maintenance_enabled": maintenance_enabled()}, headers=_AUTH_NO_STORE)


@app.get("/api/maintenance/status")
def public_maintenance_status():
    return JSONResponse(content={"maintenance_enabled": maintenance_enabled()}, headers=_AUTH_NO_STORE)


@app.get("/api/data-version")
def public_data_version():
    from backend.cache_revision import read_revision
    # A string preserves the full revision in JavaScript without integer rounding.
    return JSONResponse(content={"version": f"{read_revision():032x}"}, headers=_AUTH_NO_STORE)


class MaintenanceToggleBody(InputBody):
    enabled: bool = Field(strict=True)


@app.post("/api/admin/ops/maintenance")
def admin_set_maintenance(body: MaintenanceToggleBody, request: Request):
    _require_admin(request)
    return JSONResponse(content={"maintenance_enabled": set_maintenance(body.enabled)}, headers=_AUTH_NO_STORE)


@app.get("/api/admin/requests/export")
def admin_export_requests(request: Request):
    _require_admin(request)
    payload = requests_xlsx_bytes()
    headers = dict(_AUTH_NO_STORE)
    headers["Content-Disposition"] = 'attachment; filename="membership-requests.xlsx"'
    return Response(
        content=payload,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


@app.post("/api/admin/ops/registration")
def admin_set_registration(body: RegistrationToggleBody, request: Request):
    _require_admin(request)
    open_ = set_registration_open(body.open)
    return JSONResponse(content={"registration_open": open_}, headers=_AUTH_NO_STORE)


@app.delete("/api/admin/users/{user_id}/avatar")
def admin_delete_avatar(user_id: int, request: Request):
    admin = _require_admin(request)
    try:
        profile = clear_user_avatar(user_id, admin["id"], "admin")
    except MembershipError as err:
        _raise_membership(err)
    return JSONResponse(content=profile, headers=_AUTH_NO_STORE)


@app.exception_handler(RequestValidationError)
async def guided_validation_error(request: Request, error: RequestValidationError):
    if request.url.path.startswith("/api/"):
        return JSONResponse(status_code=422, content={"detail": {"code": "validation", "message": "اطلاعات واردشده را بررسی کنید. فیلدهای ضروری را کامل کنید و محدودیت طول متن را رعایت کنید."}}, headers={"Cache-Control": "no-store"})
    return await request_validation_exception_handler(request, error)


@app.exception_handler(Exception)
async def unexpected_error(request: Request, error: Exception):
    reference = getattr(request.state, "request_id", secrets.token_hex(8))
    log.exception("unexpected_api_error reference=%s path=%s", reference, request.url.path)
    return JSONResponse(status_code=500, content={"detail": {"code": "server", "reference": reference, "message": "خطایی در سامانه رخ داد. دوباره تلاش کنید و در صورت تکرار، کد پیگیری خطا را در تیکت بنویسید."}}, headers={"Cache-Control": "no-store", "X-Request-ID": reference, **_SECURITY_HEADERS})


from backend.support_routes import build_router as build_support_router
app.include_router(build_support_router(_require_admin, _raise_membership, _require_user))
from backend.access_routes import build_router as build_access_router
app.include_router(build_access_router(_require_admin,_require_user))

from backend.poi_routes import build_router as build_poi_router
app.include_router(build_poi_router(_require_admin, _require_user))

from backend.statistics_routes import build_router as build_statistics_router
app.include_router(build_statistics_router(_require_user))

from backend.profile_counties import router as profile_counties_router
app.include_router(profile_counties_router)

from backend.survey_routes import build_router as build_surveys_router
app.include_router(build_surveys_router(_require_user))

from backend.poi_explore import build_router as build_poi_explore_router
app.include_router(build_poi_explore_router(_require_admin, _require_user))
from backend.poi_manual import build_router as build_poi_manual_router
app.include_router(build_poi_manual_router(_require_admin, _require_user))


app.mount(
    "/",
    CachedStaticFiles(directory=str(_STATIC_ROOT), html=True),
    name="static",
)
