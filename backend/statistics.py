"""Yearbook selections. No synthetic geographic aggregation or floating point values."""
import csv
import io
import json
from collections import defaultdict

from backend.explorer_dimensions import dimension_values

LEVELS = ('national', 'province', 'county')
PROVINCE_KEYS = ('province', 'استان')
COUNTY_KEYS = ('county', 'shahrestan', 'شهرستان')
NATIONAL_LABELS = {'کلکشور', 'کشور', 'ایران', 'جمهوریاسلامیایران', 'جمع', 'کل', 'مجموع'}
TOTAL_LABELS = NATIONAL_LABELS | {'کلاستان', 'تمامشهرستانها', 'همهشهرستانها'}
BASE_WHERE = 'book=:book AND "table"=:table AND stat_name=:stat_name'


def normalized_label(value):
    return ''.join(str(value).replace('ي', 'ی').replace('ك', 'ک').replace('‌', '').split())


def national_codes(lookup):
    result = defaultdict(list)
    for row in lookup:
        key = row['dimension_name']
        totals = TOTAL_LABELS if key in COUNTY_KEYS else NATIONAL_LABELS
        if key in PROVINCE_KEYS + COUNTY_KEYS and normalized_label(row['dimension_key']) in totals:
            result[key].append(str(row['dimension_value']))
    return dict(result)


def geographic_level(dims, codes):
    if any(key in dims and dims[key] not in codes.get(key, []) for key in COUNTY_KEYS):
        return 'county'
    if any(key in dims and dims[key] not in codes.get(key, []) for key in PROVINCE_KEYS):
        return 'province'
    return 'national'


def level_sql():
    def detail(keys):
        return ' OR '.join(f"(dim_cat_values ? '{key}' AND NOT COALESCE((CAST(:national_codes AS jsonb)->'{key}') ? (dim_cat_values->>'{key}'), false))" for key in keys)
    return f"CASE WHEN {detail(COUNTY_KEYS)} THEN 'county' WHEN {detail(PROVINCE_KEYS)} THEN 'province' ELSE 'national' END"


def series_label(dims, lookup):
    labels = {(r['dimension_name'], str(r['dimension_value'])): r['dimension_key'] for r in lookup}
    keys = sorted(dims, key=lambda key: (0 if key in PROVINCE_KEYS else 1 if key in COUNTY_KEYS else 2, key))
    return ' / '.join(str(labels.get((key, dims[key]), f'{key}: {dims[key]}')) for key in keys) or 'کل کشور'


def selection_metadata(rows, lookup):
    codes = national_codes(lookup)
    labels = {(r['dimension_name'], str(r['dimension_value'])): r['dimension_key'] for r in lookup}
    levels = set()
    filters = {level: defaultdict(dict) for level in LEVELS}
    for row in rows:
        dims = dimension_values(row['dim_cat_values'])
        level = geographic_level(dims, codes)
        levels.add(level)
        for key, value in dims.items():
            filters[level][key][value] = labels.get((key, value), f'{key}: {value}')
    return dict(levels=[level for level in LEVELS if level in levels], filters={
        level: [dict(name=key, values=[dict(value=value, label=label) for value, label in sorted(values.items())])
                for key, values in sorted(filters[level].items())] for level in LEVELS})


def parse_filters(raw):
    parsed = json.loads(raw)
    if not isinstance(parsed, dict) or len(parsed) > 20 or any(
        not isinstance(key, str) or not key or not isinstance(value, (str, int)) or isinstance(value, bool)
        for key, value in parsed.items()
    ):
        raise ValueError('Filters must be an object of dimension codes')
    return dimension_values(parsed)


def csv_text(rows, lookup):
    """Export exact decimals, including nulls, and neutralize spreadsheet formulas."""
    def safe(value):
        value = str(value)
        return "'" + value if value.lstrip().startswith(('=', '+', '-', '@', '\t', '\r', '\n')) else value
    output = io.StringIO(newline='')
    writer = csv.writer(output)
    writer.writerow(['book', 'table', 'stat_name', 'geography', 'year', 'value', 'dim_cat_values'])
    for row in rows:
        dims = dimension_values(row['dim_cat_values'])
        writer.writerow([safe(row['book']), safe(row['table']), safe(row['stat_name']), safe(series_label(dims, lookup)),
            row['year'], '' if row['value'] is None else str(row['value']), json.dumps(dims, ensure_ascii=False, sort_keys=True)])
    return '\ufeff' + output.getvalue()
