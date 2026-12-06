"""Validate/import yearbook CSV or JSON: python -m scripts.import_statistics FILE --check/--apply."""
import argparse
import csv
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.dialects.postgresql import insert

from backend.explorer_dimensions import dimension_values
from backend.models import Dimension, StatBook, StatValue
from backend.settings import get_settings

REQUIRED = {'book', 'table', 'stat_name', 'year', 'value', 'dim_cat_values'}


def load_observations(path):
    with path.open(encoding='utf-8-sig', newline='') as source:
        if path.suffix.lower() == '.json':
            rows = json.load(source, parse_float=Decimal)
            if not isinstance(rows, list):
                raise ValueError('JSON input must be an array of observations')
        elif path.suffix.lower() == '.csv':
            reader = csv.DictReader(source)
            if not REQUIRED.issubset(reader.fieldnames or []):
                raise ValueError('CSV requires: ' + ', '.join(sorted(REQUIRED)))
            rows = list(reader)
        else:
            raise ValueError('Only .csv and .json are supported')
    result, seen = [], set()
    for index, row in enumerate(rows, 1):
        try:
            if not isinstance(row, dict) or not REQUIRED.issubset(row):
                raise ValueError('Missing observation columns')
            clean = {key: str(row[key]).strip() if row[key] is not None else '' for key in ('book', 'table', 'stat_name')}
            if any(not value or len(value) > 500 for value in clean.values()):
                raise ValueError('Names must contain 1–500 characters')
            year = Decimal(str(row['year']))
            if not year.is_finite() or year != year.to_integral_value() or not 1 <= year <= 9999:
                raise ValueError('Year must be an integer between 1 and 9999')
            value = None if row['value'] is None or str(row['value']).strip() == '' else Decimal(str(row['value']))
            if value is not None and not value.is_finite():
                raise ValueError('Values must be finite decimals or empty')
            dims = dimension_values(row['dim_cat_values'])
            identity = (clean['book'], clean['table'], clean['stat_name'], int(year), json.dumps(dims, sort_keys=True))
            if identity in seen:
                raise ValueError('Duplicate observation in input')
            seen.add(identity)
            result.append(dict(**clean, year=int(year), value=value, dim_cat_values=dims))
        except (ValueError, TypeError, InvalidOperation) as exc:
            raise ValueError(f'Observation {index}: {exc}') from None
    return result


def import_observations(conn, rows, apply=False):
    known = {(name, value) for name, value in conn.execute(select(Dimension.dimension_name, Dimension.dimension_value))}
    for index, row in enumerate(rows, 1):
        for key, value in row['dim_cat_values'].items():
            if (key, value) not in known:
                raise ValueError(f'Observation {index}: undefined analytics.dimensions code {key}={value}')
    if not apply:
        return
    catalogs = {(row['book'], row['table'], row['stat_name']) for row in rows}
    for book, table, stat_name in sorted(catalogs):
        conn.execute(insert(StatBook).values(book=book, table=table, stat_name=stat_name).on_conflict_do_nothing())
    for start in range(0, len(rows), 500):
        statement = insert(StatValue).values(rows[start:start + 500])
        conn.execute(statement.on_conflict_do_update(constraint='uq_stat_values_observation', set_={'value': statement.excluded.value}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check', action='store_true', help='Validate against shared dimension definitions without writing')
    mode.add_argument('--apply', action='store_true', help='Atomically create catalog entries and upsert observations')
    args = parser.parse_args()
    try:
        rows = load_observations(args.input)
        engine = create_engine(get_settings().database_url.get_secret_value())
        try:
            with engine.begin() as conn:
                import_observations(conn, rows, apply=args.apply)
        finally:
            engine.dispose()
    except ValueError as exc:
        parser.exit(2, f'{exc}\n')
    print(f'{"Imported" if args.apply else "Validated"} {len(rows)} observations.')
    if args.apply:
        from backend.cache_revision import refresh_revision
        refresh_revision()


if __name__ == '__main__':
    main()
