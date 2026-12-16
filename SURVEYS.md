# Surveys module

The surveys repository is available at `html/surveys.html` and through the Explorer. Apply the database migration with `alembic upgrade head` using the application's configured PostgreSQL `DATABASE_URL`. Migration `0037_surveys` creates the `surveys` schema and inserts fictional demonstration records; all results are explicitly labeled as sample data.

The schema contains studies, questions, ordered options, respondents, and one answer per respondent and question. Replace the demonstration studies (identified by `is_demo`) with real records using a controlled database import. A respondent and each question/option in their answers must belong to the same study and each option must belong to the answer's question. The current interface supports single-choice questions. Set the survey year according to the source's calendar; the sample years are Solar Hijri.

Analysis is computed from stored responses, with province, gender, and residence filters. Crosstab cells display row percentages among respondents who answered both questions; CSV exports counts. Province-scoped permissions restrict both the catalog and analysis to allowed respondent provinces. This module does not currently provide a data-entry/import interface, weights, significance tests, or multiple-choice analysis.
