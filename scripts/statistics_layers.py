"""Reconstruct public statistics layers without publishing administrative attributes."""
from functools import lru_cache
import gzip
import hashlib
import json
from pathlib import Path

PUBLIC = Path("assets/maps/statistics")
METADATA = Path("data/statistics")
SOURCES = {
    "province": ("Province1404.geojson",),
    "county": ("County1404.geojson",),
    "district": ("District1404.geojson",),
    "rural_district": ("Rural_district1404.geojson",),
    "settlement": ("City1404.geojson", "Village1404.geojson"),
}
PUBLIC_LAYERS = {(PUBLIC / (name + ".geojson")).as_posix(): name for name in SOURCES}


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def inputs(root, level):
    return (root / METADATA / (level + ".json.gz"),
            *(root / "data/administrative" / name for name in SOURCES[level]))


def _geometries(paths):
    for path in paths:
        for feature in json.loads(path.read_bytes())["features"]:
            yield feature["geometry"]


def _signature(paths):
    return [hashlib.sha256(path.read_bytes()).hexdigest() for path in paths]


def write_metadata(root, level, features):
    target, *paths = inputs(root, level)
    # Row order matters, especially where a source has no reliable feature ID.
    signature = _signature(paths)
    for feature, geometry in zip(features, _geometries(paths), strict=True):
        if json.loads(encode(feature["geometry"])) != geometry or feature["properties"]["id"] != feature["id"]:
            raise ValueError(f"{level}: administrative features do not match statistics layer")
    data = {"sources": signature, "properties": [f["properties"] for f in features]}
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(gzip.compress(encode(data), compresslevel=9, mtime=0))


def features(root, level):
    metadata, *paths = inputs(root, level)
    data = json.loads(gzip.decompress(metadata.read_bytes()))
    if data["sources"] != _signature(paths):
        raise ValueError(f"{level}: administrative sources changed. Run scripts/build_statistics_boundaries.py again.")
    return [dict(type="Feature", id=p["id"], properties=p, geometry=g)
            for p, g in zip(data["properties"], _geometries(paths), strict=True)]


def layer_bytes(root, level):
    return encode(dict(type="FeatureCollection", features=features(root, level)))


def version(root, level):
    path = root / PUBLIC / (level + ".geojson")
    paths = inputs(root, level) if level in SOURCES and not path.is_file() else (path,)
    return tuple(p.stat().st_mtime_ns for p in paths)


@lru_cache(maxsize=5)
def development_layer(root, level, revision):
    return layer_bytes(root, level)
