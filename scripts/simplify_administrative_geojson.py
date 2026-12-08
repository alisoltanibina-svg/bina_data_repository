"""Prepare lighter display GeoJSONs while preserving features and attributes.

Defaults to an audit only. Use --apply to replace the files after validation;
byte-for-byte originals are backed up under tmp before any replacement.
Point coordinates stay unchanged. Polygon coordinates retain six decimal
places, and shared edges are simplified together. Existing coverage defects
are protected rather than independently simplifying neighbouring polygons.

    python scripts/simplify_administrative_geojson.py --apply
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
from uuid import uuid4

import numpy as np
from pyproj import Transformer
import shapely
from shapely.geometry import mapping, shape

ROOT = Path(__file__).resolve().parents[1]
METRIC_CRS = (
    '+proj=lcc +lat_1=27 +lat_2=38 +lat_0=32.5 +lon_0=53 '
    '+datum=WGS84 +units=m +no_defs'
)
PROJECT = Transformer.from_crs('EPSG:4326', METRIC_CRS, always_xy=True).transform
SUPPORTED_CRS = {
    None, 'urn:ogc:def:crs:OGC:1.3:CRS84', 'EPSG:4326',
    'urn:ogc:def:crs:EPSG::4326',
}


def encoded(document):
    return json.dumps(document, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def invalid_coverage_indices(geometries):
    return {i for i, edge in enumerate(shapely.coverage_invalid_edges(geometries)) if not edge.is_empty}


def structure(geometry):
    parts = list(geometry.geoms) if geometry.geom_type == 'MultiPolygon' else [geometry]
    return geometry.geom_type, len(parts), tuple(len(part.interiors) for part in parts)


def validate_shapes(original, candidate, allowed_coverage_defects):
    if not shapely.is_valid(candidate).all() or shapely.is_empty(candidate).any():
        raise ValueError('Simplification produced an invalid or empty geometry')
    if any(structure(a) != structure(b) for a, b in zip(original, candidate)):
        raise ValueError('Simplification changed a geometry type, island count, or hole count')
    introduced = invalid_coverage_indices(candidate) - allowed_coverage_defects
    if introduced:
        raise ValueError(f'New shared-border defects in features {sorted(int(i) for i in introduced)}')


def prepare(path, raw, tolerance_m=100, precision=6):
    document = json.loads(raw)
    if document.get('type') != 'FeatureCollection' or not document.get('features'):
        raise ValueError(f'{path.name}: expected a nonempty FeatureCollection')
    crs = ((document.get('crs') or {}).get('properties') or {}).get('name')
    if crs not in SUPPORTED_CRS:
        raise ValueError(f'{path.name}: expected WGS84 longitude/latitude coordinates')
    features = document['features']
    original = np.array([shape(f['geometry']) for f in features], dtype=object)
    if not shapely.is_valid(original).all() or shapely.is_empty(original).any():
        raise ValueError(f'{path.name}: source has invalid or empty geometries')
    bounds = shapely.total_bounds(original)
    if not (43 <= bounds[0] <= bounds[2] <= 64 and 24 <= bounds[1] <= bounds[3] <= 41):
        raise ValueError(f'{path.name}: expected administrative coordinates within Iran')
    kinds = {g.geom_type for g in original}
    frozen = set()
    defects_before = set()
    defects_after = set()
    maximum_deviation = 0.0
    maximum_area_change = 0.0
    effective_tolerance_m = 0.0
    output = document
    geometries = original

    if kinds == {'Point'}:
        # A point has no redundant boundary vertices: compact its JSON only.
        method = 'compact_json_only'
    elif kinds <= {'Polygon', 'MultiPolygon'}:
        if shapely.has_z(original).any() or shapely.has_m(original).any():
            raise ValueError(f'{path.name}: this display simplifier expects 2D polygons')
        defects_before = invalid_coverage_indices(original)
        rounded = shapely.transform(original, lambda coordinates: np.round(coordinates, precision))
        validate_shapes(original, rounded, defects_before)
        frozen = invalid_coverage_indices(rounded)
        eligible = np.array([i not in frozen for i in range(len(original))])
        if not shapely.coverage_is_valid(rounded[eligible]):
            raise ValueError(f'{path.name}: the editable subset is not a valid polygon coverage')
        projected_original = shapely.transform(original, PROJECT, interleaved=False)
        areas = shapely.area(projected_original)
        # VW uses triangle areas, not a strict distance tolerance. Measure the
        # resulting displacement in metres and back off if the budget is exceeded.
        for attempt in range(10):
            effective_tolerance_m = tolerance_m / (2 ** attempt)
            geometries = rounded.copy()
            geometries[eligible] = shapely.coverage_simplify(
                rounded[eligible], effective_tolerance_m / 111320,
                # With defects, leave the subset's perimeter fixed so that
                # neighbours of protected features retain their shared edges.
                simplify_boundary=not frozen,
            )
            validate_shapes(original, geometries, defects_before)
            projected_result = shapely.transform(geometries, PROJECT, interleaved=False)
            maximum_deviation = float(shapely.hausdorff_distance(
                projected_original, projected_result, densify=0.5,
            ).max())
            maximum_area_change = float((np.abs(shapely.area(projected_result) - areas) / areas * 100).max())
            if maximum_deviation <= tolerance_m and maximum_area_change <= 0.5:
                break
        else:
            raise ValueError(f'{path.name}: could not meet displacement and area checks')
        defects_after = invalid_coverage_indices(geometries)
        output = {
            **document,
            'features': [{**f, 'geometry': mapping(g)} for f, g in zip(features, geometries)],
        }
        # Supplied bbox metadata must describe the resulting display geometry.
        if 'bbox' in output:
            output['bbox'] = shapely.total_bounds(geometries).tolist()
        for feature, geometry in zip(output['features'], geometries):
            if 'bbox' in feature:
                feature['bbox'] = list(geometry.bounds)
        method = 'rounded_shared_edge_coverage_simplification'
    else:
        raise ValueError(f'{path.name}: unsupported geometry types {sorted(kinds)}')

    result = encoded(output)
    if len(result) > len(raw):
        raise ValueError(f'{path.name}: output is larger than its source')
    restored = json.loads(result)
    if len(restored['features']) != len(features):
        raise ValueError('Feature count changed')
    for before, after in zip(features, restored['features']):
        if {k: v for k, v in before.items() if k not in ('geometry', 'bbox')} != {
            k: v for k, v in after.items() if k not in ('geometry', 'bbox')
        }:
            raise ValueError('A feature ID, property, or other attribute changed')
        if kinds == {'Point'} and before['geometry'] != after['geometry']:
            raise ValueError('A point location changed')
    summary = dict(
        file=path.name, method=method, features=len(features), geometry_types=sorted(kinds),
        bytes_before=len(raw), bytes_after=len(result),
        reduction_percent=round(100 * (1 - len(result) / len(raw)), 2),
        vertices_before=int(shapely.get_num_coordinates(original).sum()),
        vertices_after=int(shapely.get_num_coordinates(geometries).sum()),
        max_measured_deviation_m=round(maximum_deviation, 3),
        max_area_change_percent=round(maximum_area_change, 5),
        effective_tolerance_m=effective_tolerance_m,
        protected_features=len(frozen),
        coverage_defect_features_before=len(defects_before),
        coverage_defect_features_after=len(defects_after),
        sha256_before=hashlib.sha256(raw).hexdigest(), sha256_after=hashlib.sha256(result).hexdigest(),
    )
    return result, summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path, default=ROOT / 'data/administrative')
    parser.add_argument('--tolerance-m', type=float, default=100)
    parser.add_argument('--precision', type=int, default=6)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--report', type=Path, default=ROOT / 'tmp/administrative-simplification-report.json')
    args = parser.parse_args()
    if not math.isfinite(args.tolerance_m) or args.tolerance_m <= 0 or not 6 <= args.precision <= 12:
        parser.error('Use a positive finite tolerance and coordinate precision between 6 and 12')
    directory = args.directory.resolve()
    paths = sorted(directory.glob('*.geojson'))
    if not paths:
        parser.error('No .geojson files found in the selected directory')
    prepared = []
    for path in paths:
        raw = path.read_bytes()
        result, summary = prepare(path, raw, args.tolerance_m, args.precision)
        prepared.append((path, raw, result, summary))
        print(f"Validated {path.name}: {len(raw):,} -> {len(result):,} bytes ({summary['reduction_percent']}% smaller)", flush=True)
    backup = None
    if args.apply:
        # Check all sources before writing anything, then preserve all originals.
        if any(path.read_bytes() != raw for path, raw, _, _ in prepared):
            raise RuntimeError('Source files changed during preparation; no replacements made')
        backup = ROOT / 'tmp' / ('administrative-originals-' + uuid4().hex[:12])
        backup.mkdir(parents=True, exist_ok=False)
        for path, raw, _, _ in prepared:
            with (backup / path.name).open('xb') as handle:
                handle.write(raw)
        for path, _, result, _ in prepared:
            temporary = path.with_name(path.name + '.' + uuid4().hex + '.tmp')
            try:
                with temporary.open('xb') as handle:
                    handle.write(result)
                temporary.replace(path)
            finally:
                temporary.unlink(missing_ok=True)
    before = sum(len(raw) for _, raw, _, _ in prepared)
    after = sum(len(result) for _, _, result, _ in prepared)
    report = dict(
        applied=args.apply, directory=str(directory), backup_directory=str(backup) if backup else None,
        tolerance_m=args.tolerance_m, coordinate_decimal_places=args.precision,
        shapely_version=shapely.__version__, point_coordinates_unchanged=True,
        files=[summary for _, _, _, summary in prepared],
        totals=dict(bytes_before=before, bytes_after=after, reduction_percent=round(100 * (1 - after / before), 2)),
    )
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k != 'files'}, indent=2), flush=True)


if __name__ == '__main__':
    main()
