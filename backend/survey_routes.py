"""Survey repository and analysis, scoped to the viewer's permitted provinces."""
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from backend import database, access_control as access


def build_router(require_user):
    router = APIRouter(prefix='/api/surveys', tags=['surveys'])

    @router.get('/catalog')
    def catalog(request: Request):
        require_user(request)
        with database.db_connection() as conn:
            params = {}
            predicate = access.sql_provinces('r.province', params)
            studies = database.fetchall_dicts(conn, f'''SELECT s.*, count(r.id) AS sample_size FROM surveys.studies s
                JOIN surveys.respondents r ON r.study_id=s.id AND ({predicate}) GROUP BY s.id ORDER BY s.year DESC, s.id''', params)
            ids = [s['id'] for s in studies]
            questions = database.fetchall_dicts(conn, 'SELECT * FROM surveys.questions WHERE study_id = ANY(:ids) ORDER BY id', {'ids': ids}) if ids else []
        return JSONResponse({'studies': studies, 'questions': questions}, headers={'Cache-Control':'private, no-store'})

    @router.get('/analysis')
    def analysis(request: Request, study_id: int, question_id: int, column_id: int = 0,
                 province: str = '', gender: str = '', residence: str = '', background: str = ''):
        require_user(request)
        field = {'province': 'r.province', 'gender': 'r.gender', 'residence': 'r.residence'}.get(background)
        if background and (not field or column_id):
            raise HTTPException(422, 'یک پرسش معتبر برای مقایسه انتخاب کنید.')
        with database.db_connection() as conn:
            params = dict(study=study_id, question=question_id, column=column_id, province=province, gender=gender, residence=residence)
            qs = database.fetchall_dicts(conn, 'SELECT id FROM surveys.questions WHERE study_id=:study AND id IN (:question,:column)', params)
            found = {q['id'] for q in qs}
            if question_id not in found or (column_id and column_id not in found): raise HTTPException(404, 'پرسش یافت نشد')
            if province: access.require_province(province)
            predicate = access.sql_provinces('r.province', params)
            where = f"r.study_id=:study AND ({predicate}) AND (:province='' OR r.province=:province) AND (:gender='' OR r.gender=:gender) AND (:residence='' OR r.residence=:residence)"
            sample = database.fetchone_dict(conn, f'SELECT count(*) AS n FROM surveys.respondents r WHERE {where}', params)['n']
            distribution = database.fetchall_dicts(conn, f'''SELECT o.id,o.label,o.position,count(a.respondent_id) AS n FROM surveys.options o
                LEFT JOIN surveys.answers a ON a.option_id=o.id AND a.question_id=o.question_id AND a.respondent_id IN
                (SELECT r.id FROM surveys.respondents r WHERE {where}) WHERE o.question_id=:question GROUP BY o.id ORDER BY o.position''', params)
            matrix = []
            columns = []
            if field:
                # Only the allowlisted expression above enters SQL. Keep the same
                # respondent scope for both the group labels and the counts.
                matrix = database.fetchall_dicts(conn, f'''SELECT x.option_id AS row_id,
                    {field} AS column_id, count(*) AS n FROM surveys.respondents r
                    JOIN surveys.answers x ON x.respondent_id=r.id AND x.question_id=:question
                    WHERE {where} GROUP BY x.option_id, {field}''', params)
                columns = database.fetchall_dicts(conn, f'''SELECT DISTINCT {field} AS id, {field} AS label
                    FROM surveys.respondents r WHERE {where} ORDER BY label''', params)
            elif column_id:
                matrix = database.fetchall_dicts(conn, f'''SELECT x.option_id AS row_id,y.option_id AS column_id,count(*) AS n FROM surveys.respondents r
                    JOIN surveys.answers x ON x.respondent_id=r.id AND x.question_id=:question
                    JOIN surveys.answers y ON y.respondent_id=r.id AND y.question_id=:column WHERE {where} GROUP BY x.option_id,y.option_id''', params)
                columns = database.fetchall_dicts(conn,'SELECT id,label,position FROM surveys.options WHERE question_id=:column ORDER BY position',params)
            provinces = database.fetchall_dicts(conn, f'SELECT DISTINCT r.province FROM surveys.respondents r WHERE r.study_id=:study AND ({predicate}) ORDER BY r.province',params)
        return JSONResponse(dict(sample=sample, distribution=distribution, matrix=matrix, columns=columns, provinces=[p['province'] for p in provinces]), headers={'Cache-Control':'private, no-store'})
    return router
