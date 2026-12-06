# Statistical yearbooks

The authenticated module is `/html/statistics.html`. Apply the database migration
before deploying the new backend. No example observations or dimension definitions
are inserted into production. Runtime dependencies are already in requirements.txt;
the UI uses the locally bundled Chart.js and Peyda font.

## Benchmark and interaction design

| System | Relevant patterns | Decision |
| --- | --- | --- |
| [Eurostat Data Browser](https://ec.europa.eu/eurostat/web/user-guides/data-browser/data-selection-display/customise-data-selection) | Multidimensional tables, time filters, explicit regional levels | Primary model: book → table → statistic, geography switch, filters, table first |
| [OECD Data Explorer](https://www.oecd.org/en/data/insights/data-explainers/2024/09/OECD-DE-FAQ.html) | Shareable selection URLs, unavailable filter states | Preserve selections in URLs and disable geographic levels with no recorded observations |
| [World Bank DataBank](https://databank.worldbank.org/FAQ/Html/DataBank-FAQ.html) | Geography/series/time selection, tabular exploration | Separate statistic, geography, and year controls; exact-value CSV downloads |

Eurostat is the closest fit because the source is multidimensional yearbook tables
with subnational geography. The page retains the dashboard's Persian RTL interface
and cream/olive identity. Table, trend and latest-selected-year comparison views
share the same selection. Charts show at most 12 series from the visible page and
state that limit; values are never summed across dimensions. Missing is `—`, zero
remains zero. Charts use JavaScript numbers; the table and CSV retain exact decimals.

## Deployment

With the deployment's existing PostgreSQL `DATABASE_URL` configured:

```sh
python -m pip install -r requirements.txt
python -m alembic upgrade head
python scripts/build_frontend.py
python scripts/refresh_data_cache.py
```

This assumes the installation has already completed migration 0023's separately
documented schema cutover. Revision `0035_statistical_yearbooks` creates only the
`statistics` schema/tables, a dimension validation trigger, and a missing yearbooks
module catalog entry. It recognizes the imported `Module_name` capitalization and
preserves existing module records. Run migrations as the existing migration owner.
If the runtime role differs, grant it USAGE on `statistics` and SELECT on its tables;
grant import roles INSERT/UPDATE on both tables, SELECT on analytics.dimensions and
USAGE/SELECT on statistics sequences. Follow the deployment's existing role policy.
The migration refuses a destructive downgrade of imported statistical data.

## Storage

`statistics.stat_books` has the requested `book`, `table`, `stat_name` columns as a
composite primary key. `statistics.stat_values` has those three columns, `year`,
unbounded PostgreSQL NUMERIC `value` (nullable), JSONB `dim_cat_values`, and the usual
identity `id`. Its composite foreign key prevents orphan observations. A unique
constraint prevents duplicate year/dimension combinations for one catalog item.
Names are nonempty; years are 1–9999; values cannot be NaN or infinity. The reserved
SQL identifier `table` is always quoted. Indexes support selection and JSONB filters.

The existing indicator value model is `analytics.kindicator_score`, whose JSONB
dimension format is reused without adding another dimension dictionary. Each entry
maps `dimension_name` to `dimension_value`; `analytics.dimensions.dimension_key`
supplies its display label. A trigger validates every code and normalizes numeric
codes to strings, including direct SQL imports. Maintain dimension definitions
before loading observations. Never insert invented or inferred totals.

Geography is derived from dimensions, without an extra mandatory storage column:

* Province keys: `province` or `استان`.
* County keys: `county`, `shahrestan`, or `شهرستان`; include the province code to
  support parent-province filtering and distinguish repeated county names.
* A specific county takes precedence over a specific province. A specific province
  takes precedence over national. Aggregate codes are recognized by shared labels
  such as `کل کشور`, `کل استان`, `جمع`, `کل`, `مجموع`; code `0` is not assumed to be
  national. A row without province/county detail is a national observation.
* Use one province key and one county key consistently per source; do not combine
  aliases for the same geographic dimension. Omit a county code on province totals
  or use a defined aggregate code. Omit province/county keys for a national row or
  use defined national aggregate codes. Empty dimensions `{}` are valid national
  observations when there is no other breakdown.

## Import

Use UTF-8 CSV with these headers, or a JSON array with the same keys:

```text
book,table,stat_name,year,value,dim_cat_values
```

For example, the following observation is valid **only if** `province=1` is already
defined in analytics.dimensions. This is format documentation, not seed data:

```json
[{"book":"سرزمین و آب‌وهوا","table":"تقسیمات کشوری به تفکیک استان","stat_name":"تعداد کل آبادی‌ها","year":1403,"value":"12345.50","dim_cat_values":{"province":"1"}}]
```

The importer also accepts the existing legacy dimension text (`{province:1}`) and
converts it using the shared indicator parser. Prefer JSON objects. Empty values
become NULL. Commas in CSV JSON cells must be properly quoted by a CSV writer.
Numeric strings preserve decimal precision. Duplicate observations within a file
and unknown dimension codes are rejected before writes. An apply runs in one
transaction; existing observation identities update only `value`.

```sh
python -m scripts.import_statistics path/to/yearbook.csv --check
python -m scripts.import_statistics path/to/yearbook.csv --apply
```

`--check` reads definitions but writes nothing. The apply refreshes the dashboard
cache revision after committing. Direct SQL imports should explicitly refresh it.

## Read API and limits

All endpoints require the existing user session and return private, uncached data:

* `GET /api/statistics/catalog`: registered book/table/statistic items.
* `GET /api/statistics/selection?book=…&table=…&stat_name=…`: recorded years,
  geographic levels and dimension options per level (up to 20,000 distinct series).
* `GET /api/statistics/data`: same item keys plus `level` (`national`, `province`,
  `county`), optional `year_from`, `year_to`, JSON `filters`, `offset`, `limit`.
  Pages contain complete series (up to 100 per page), never partial year ranges.
  Decimal values are JSON strings; nulls stay null. Count and page reads share a
  repeatable-read snapshot. The UI defaults to 50 series per page.
* `GET /api/statistics/export`: same selection except pagination. CSV includes
  **all** matching observations, not just the current page; above 100,000 rows it
  returns 413 asking for narrower filters. Text fields are protected against
  spreadsheet formula injection; numeric values retain their signs and precision.

No live database was requested in this workspace; apply the migration in deployment.
