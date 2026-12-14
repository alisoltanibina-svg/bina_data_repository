"""Survey repository and explicitly fictional demonstration responses."""
from alembic import op
import sqlalchemy as sa

revision = '0037_surveys'
down_revision = '0036_access_control'
branch_labels = depends_on = None

def upgrade():
    op.execute('CREATE SCHEMA IF NOT EXISTS surveys')
    op.create_table('studies', sa.Column('id', sa.Integer, primary_key=True), sa.Column('title', sa.Text, nullable=False), sa.Column('description', sa.Text, nullable=False), sa.Column('year', sa.Integer, nullable=False), sa.Column('scope', sa.Text, nullable=False), sa.Column('topic', sa.Text, nullable=False), sa.Column('methodology', sa.Text, nullable=False), sa.Column('is_demo', sa.Boolean, nullable=False, server_default=sa.true()), schema='surveys')
    op.create_table('questions', sa.Column('id', sa.Integer, primary_key=True), sa.Column('study_id', sa.Integer, sa.ForeignKey('surveys.studies.id', ondelete='CASCADE'), nullable=False), sa.Column('code', sa.String(30), nullable=False), sa.Column('text', sa.Text, nullable=False), sa.Column('group_name', sa.Text, nullable=False), sa.UniqueConstraint('study_id','code'), schema='surveys')
    op.create_table('options', sa.Column('id', sa.Integer, primary_key=True), sa.Column('question_id', sa.Integer, sa.ForeignKey('surveys.questions.id', ondelete='CASCADE'), nullable=False), sa.Column('label', sa.Text, nullable=False), sa.Column('position', sa.Integer, nullable=False), sa.UniqueConstraint('question_id','position'), schema='surveys')
    op.create_table('respondents', sa.Column('id', sa.Integer, primary_key=True), sa.Column('study_id', sa.Integer, sa.ForeignKey('surveys.studies.id', ondelete='CASCADE'), nullable=False), sa.Column('province', sa.Text, nullable=False), sa.Column('gender', sa.Text, nullable=False), sa.Column('residence', sa.Text, nullable=False), schema='surveys')
    op.create_table('answers', sa.Column('respondent_id', sa.Integer, sa.ForeignKey('surveys.respondents.id', ondelete='CASCADE'), primary_key=True), sa.Column('question_id', sa.Integer, sa.ForeignKey('surveys.questions.id', ondelete='CASCADE'), primary_key=True), sa.Column('option_id', sa.Integer, sa.ForeignKey('surveys.options.id', ondelete='CASCADE'), nullable=False), schema='surveys')
    studies=sa.table('studies',sa.column('id',sa.Integer()),sa.column('title',sa.Text()),sa.column('description',sa.Text()),sa.column('year',sa.Integer()),sa.column('scope',sa.Text()),sa.column('topic',sa.Text()),sa.column('methodology',sa.Text()),schema='surveys')
    op.bulk_insert(studies,[dict(id=1,title='ارزش‌ها و نگرش‌های فرهنگی',description='نگاهی نمونه به ارزش‌ها، اعتماد اجتماعی و زندگی فرهنگی در ایران.',year=1402,scope='ملی',topic='فرهنگ و جامعه',methodology='داده‌های ساختگی برای نمایش قابلیت‌های سامانه؛ این نتایج بیانگر واقعیت نیستند.'),dict(id=2,title='مشارکت در فعالیت‌های فرهنگی',description='نمونه‌ای از پرسش‌ها درباره حضور در فعالیت‌های فرهنگی و هنری.',year=1401,scope='استانی',topic='مشارکت فرهنگی',methodology='پاسخ‌های این پیمایش صرفاً برای نمایش ساخته شده‌اند.'),dict(id=3,title='رسانه و زندگی روزمره',description='بررسی نمونه‌ای عادت‌های رسانه‌ای و منابع اطلاع‌رسانی.',year=1400,scope='ملی',topic='رسانه',methodology='پاسخ‌های این پیمایش صرفاً برای نمایش ساخته شده‌اند.')])
    questions=sa.table('questions',sa.column('id',sa.Integer()),sa.column('study_id',sa.Integer()),sa.column('code',sa.Text()),sa.column('text',sa.Text()),sa.column('group_name',sa.Text()),schema='surveys')
    qs=[(1,1,'Q01','میزان اعتماد شما به نهادهای فرهنگی چقدر است؟','اعتماد اجتماعی'),(2,1,'Q02','با افزایش حمایت از فعالیت‌های فرهنگی چقدر موافقید؟','نگرش فرهنگی'),(3,1,'Q03','از کیفیت زندگی خود چقدر رضایت دارید؟','کیفیت زندگی'),(4,2,'Q01','چند بار در فعالیت‌های فرهنگی شرکت می‌کنید؟','مشارکت'),(5,2,'Q02','دسترسی به فضاهای فرهنگی را چگونه ارزیابی می‌کنید؟','دسترسی'),(6,3,'Q01','چقدر به رسانه‌ها اعتماد دارید؟','رسانه'),(7,3,'Q02','چند وقت یک‌بار کتاب می‌خوانید؟','مطالعه')]
    op.bulk_insert(questions,[dict(zip(('id','study_id','code','text','group_name'),q)) for q in qs])
    options=sa.table('options',sa.column('id',sa.Integer()),sa.column('question_id',sa.Integer()),sa.column('label',sa.Text()),sa.column('position',sa.Integer()),schema='surveys')
    labels={1:['زیاد','متوسط','کم'],2:['کاملاً موافق','موافق','نظری ندارم','مخالف','کاملاً مخالف'],3:['زیاد','متوسط','کم'],4:['اغلب','گاهی','به‌ندرت'],5:['خوب','متوسط','ضعیف'],6:['زیاد','متوسط','کم'],7:['اغلب','گاهی','به‌ندرت']}
    op.bulk_insert(options,[dict(id=q*10+i,question_id=q,label=label,position=i) for q,ls in labels.items() for i,label in enumerate(ls,1)])
    respondents=sa.table('respondents',sa.column('id',sa.Integer()),sa.column('study_id',sa.Integer()),sa.column('province',sa.Text()),sa.column('gender',sa.Text()),sa.column('residence',sa.Text()),schema='surveys')
    answers=sa.table('answers',sa.column('respondent_id',sa.Integer()),sa.column('question_id',sa.Integer()),sa.column('option_id',sa.Integer()),schema='surveys')
    provinces=['تهران','اصفهان','فارس','خراسان رضوی']; rs=[]; ans=[]
    for study in (1,2,3):
        for i in range(120):
            rid=study*1000+i; rs.append(dict(id=rid,study_id=study,province=provinces[i%4],gender=['زن','مرد'][(i//4)%2],residence=['شهری','روستایی'][(i//8)%2]))
            for q in [x[0] for x in qs if x[1]==study]:
                n=len(labels[q]); choice=((i*7+i//(q+2)+q)%n)+1; ans.append(dict(respondent_id=rid,question_id=q,option_id=q*10+choice))
    op.bulk_insert(respondents,rs); op.bulk_insert(answers,ans)
    for table in ('studies','questions','options','respondents'):
        op.execute(f"SELECT setval(pg_get_serial_sequence('surveys.{table}', 'id'), (SELECT max(id) FROM surveys.{table}))")
    op.execute("UPDATE accounts.access_pages SET entry_path='surveys.html' WHERE page_key='surveys'")

def downgrade():
    op.execute("UPDATE accounts.access_pages SET entry_path='explorer.html?module=surveys' WHERE page_key='surveys'")
    for table in ('answers','respondents','options','questions','studies'): op.drop_table(table,schema='surveys')
    op.execute('DROP SCHEMA surveys')
