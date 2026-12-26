(() => {
'use strict';
const app=document.getElementById('survey-app'), state={view:'catalog',studies:[],questions:[],study:0,question:0,column:0,province:'',gender:'',residence:'',search:'',topic:'',year:''};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=x=>Number(x||0).toLocaleString('fa-IR');
const study=()=>state.studies.find(x=>x.id===state.study);
const questions=()=>state.questions.filter(x=>x.study_id===state.study);
const question=id=>questions().find(x=>x.id===id);
const options=(list,value,empty)=>`<option value="">${empty}</option>`+list.map(x=>`<option value="${esc(x)}" ${x===value?'selected':''}>${esc(x)}</option>`).join('');
async function api(path){const r=await fetch((window.API_BASE_URL||'')+'/api/surveys/'+path,{credentials:'include'});if(!r.ok)throw Error(r.status===403?'دسترسی به این بخش مجاز نیست.':r.status===401?'برای مشاهده پیمایش‌ها وارد حساب خود شوید.':'دریافت اطلاعات ممکن نشد.');return r.json()}
function matrix(d,pct){return `<section class="card"><h3>${esc(question(state.question)?.text)} × ${esc(question(state.column)?.text)}</h3><p class="muted">درصد هر سلول از پاسخ‌های معتبر همان سطر</p><div class="table-wrap"><table><thead><tr><th>پاسخ</th>${d.columns.map(c=>`<th>${esc(c.label)}</th>`).join('')}<th>تعداد</th></tr></thead><tbody>${d.distribution.map(r=>{const cells=d.columns.map(c=>d.matrix.find(x=>x.row_id===r.id&&x.column_id===c.id)?.n||0),total=cells.reduce((a,b)=>a+b,0);return `<tr><th>${esc(r.label)}</th>${cells.map(n=>`<td>${pct(n,total)}</td>`).join('')}<td>${num(total)}</td></tr>`}).join('')}</tbody></table></div></section>`}
function exportCsv(d,cross){const rows=cross?[[question(state.question).text,...d.columns.map(c=>c.label)],...d.distribution.map(r=>[r.label,...d.columns.map(c=>d.matrix.find(x=>x.row_id===r.id&&x.column_id===c.id)?.n||0)])]:[['پاسخ','تعداد'],...d.distribution.map(r=>[r.label,r.n])];const csv='\ufeff'+rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='survey-demo.csv';a.click();URL.revokeObjectURL(url)}
const menu=document.getElementById('survey-menu');
const heading=document.querySelector('.survey-heading h1');
const get=id=>document.getElementById(id);
const years=y=>Number(y).toLocaleString('fa-IR',{useGrouping:false});
const pct=(n,total)=>total?num(Number((100*n/total).toFixed(1)))+'٪':'—';
let requestId=0;
function title(text) {
    heading.textContent=text;
    heading.focus({preventScroll:true});
    window.scrollTo(0,0);
}

function catalog() {
    ++requestId;
    state.view='catalog';
    title('فهرست پیمایش‌ها');
    menu.innerHTML='<h3>انتخاب پیمایش</h3>'+state.studies.map(s=>
        `<button data-open="${s.id}">${esc(s.title)}</button>`).join('');
    app.innerHTML=`<div class="filters">
        <input aria-label="جستجوی پیمایش" id="search" type="search" placeholder="جستجوی پیمایش یا موضوع…" value="${esc(state.search)}">
        <select aria-label="موضوع" id="topic">${options([...new Set(state.studies.map(s=>s.topic))],state.topic,'همه موضوع‌ها')}</select>
        <select aria-label="سال" id="year">${options([...new Set(state.studies.map(s=>String(s.year)))],state.year,'همه سال‌ها')}</select>
    </div><div class="shelf"></div>`;
    function filter() {
        const filtered=state.studies.filter(s=>[s.title,s.description,s.topic].join(' ').includes(state.search.trim()) &&
            (!state.topic||s.topic===state.topic) && (!state.year||String(s.year)===state.year));
        app.querySelector('.shelf').innerHTML=filtered.map(s=>`
            <article class="survey-cover">
                <div class="cover-art">
                    <span>${esc(s.topic)} · ${years(s.year)}</span>
                    <h2>${esc(s.title)}</h2>
                    <span>${esc(s.scope)} · ${num(s.sample_size)} پاسخ‌دهنده</span>
                </div>
                <p>${esc(s.description)}</p>
                <button class="pill" data-open="${s.id}">مطالعه گزارش ←</button>
            </article>`).join('') || '<p role="status">پیمایشی با این مشخصات پیدا نشد.</p>';
    }
    for(const key of ['search','topic','year']) get(key).oninput=event=>{
        state[key]=event.target.value;
        filter();
    };
    filter();
}

function openStudy(id) {
    Object.assign(state,{study:id,view:'book',province:'',gender:'',residence:'',column:0});
    const list=questions(), s=study();
    title(s.title);
    menu.innerHTML=`<button id="catalog">→ فهرست پیمایش‌ها</button>
        <details id="contents" ${window.innerWidth>767?'open':''}>
            <summary>پرسش‌ها <small>${num(list.length)}</small></summary>
            ${list.map((q,i)=>`<button data-question="${q.id}"><span>${num(i+1)}</span>${esc(q.text)}</button>`).join('')}
        </details>`;
    get('catalog').onclick=catalog;
    if(!list.length) {
        ++requestId;
        app.innerHTML='<p>پرسشی برای این پیمایش ثبت نشده است.</p>';
        return;
    }
    app.innerHTML=`<div class="tools">
        <label>استان<select id="province"><option value="">همه</option></select></label>
        <label>جنسیت<select id="gender">${options(['زن','مرد'],'','همه')}</select></label>
        <label>محل سکونت<select id="residence">${options(['شهری','روستایی'],'','همه')}</select></label>
        <button id="export" class="pill" disabled>دریافت CSV ↓</button>
    </div>
    <div class="pager">
        <button id="prev" aria-keyshortcuts="ArrowRight">→ قبلی</button>
        <span id="position" aria-live="polite"></span>
        <button id="next" aria-keyshortcuts="ArrowLeft">بعدی ←</button>
    </div>
    <div id="book" aria-label="گزارش پیمایش"></div>
    <div id="feedback" role="status"></div>
    <details class="supplement" id="cross" ${list.length<2?'hidden':''}>
        <summary>تحلیل متقاطع</summary>
        <label>مقایسه با پرسش<select id="column"></select></label>
        <div id="matrix"></div>
    </details>
    <details class="supplement"><summary>درباره پیمایش</summary>
        <p>${years(s.year)} · ${esc(s.scope)} · ${num(s.sample_size)} پاسخ‌دهنده در محدوده دسترسی شما</p>
        <p>${esc(s.description)}</p><p>${esc(s.methodology)}</p>
    </details>`;
    get('prev').onclick=()=>step(-1);
    get('next').onclick=()=>step(1);
    for(const key of ['province','gender','residence','column']) get(key).onchange=event=>{
        state[key]=key==='column'?Number(event.target.value):event.target.value;
        results();
    };
    get('cross').ontoggle=()=>{if(state.view==='book') results();};
    let start;
    get('book').ontouchstart=e=>{start=e.touches.length===1?e.touches[0]:null;};
    get('book').ontouchend=e=>{
        if(!start) return;
        const end=e.changedTouches[0], dx=end.clientX-start.clientX;
        if(Math.abs(dx)>60 && Math.abs(dx)>2*Math.abs(end.clientY-start.clientY)) step(Math.sign(dx));
        start=null;
    };
    go(list[0].id,true);
}

function step(delta) {
    const list=questions(), target=list[list.findIndex(q=>q.id===state.question)+delta];
    if(target) go(target.id);
}

function go(id,first=false) {
    const list=questions(), index=list.findIndex(q=>q.id===id);
    if(index<0 || (!first && id===state.question)) return;
    const direction=first?0:Math.sign(index-list.findIndex(q=>q.id===state.question));
    state.question=id;
    const others=list.filter(q=>q.id!==id);
    if(!state.column || state.column===id) state.column=others[0]?.id||0;
    get('column').innerHTML=others.map(q=>`<option value="${q.id}" ${q.id===state.column?'selected':''}>${esc(q.text)}</option>`).join('');
    get('prev').disabled=index===0;
    get('next').disabled=index===list.length-1;
    get('position').textContent='پرسش '+num(index+1)+' از '+num(list.length);
    menu.querySelectorAll('[data-question]').forEach(button=>{
        if(Number(button.dataset.question)===id) button.setAttribute('aria-current','page');
        else button.removeAttribute('aria-current');
    });
    if(window.innerWidth<=767) get('contents').open=false;
    if(!first && get('book').getBoundingClientRect().top<140) {
        window.scrollBy(0,get('book').getBoundingClientRect().top-150);
    }
    results(direction);
}

function spread(d,valid) {
    const q=question(state.question), list=questions(), number=list.indexOf(q)+1;
    return `<section class="leaf right">
        <div class="running">پرسش ${num(number)} · ${esc(q.group_name)} <bdi>${esc(q.code)}</bdi></div>
        <h2>${esc(q.text)}</h2>
        <div class="bars">${d.distribution.map(x=>`<div>
            <div class="bar-label"><span>${esc(x.label)}</span><b>${pct(x.n,valid)}</b></div>
            <div class="track"><div style="width:${valid?100*x.n/valid:0}%"></div></div>
        </div>`).join('')}</div>
        <footer>توزیع پاسخ‌ها <span>${num(number*2-1)}</span></footer>
    </section>
    <section class="leaf left">
        <div class="running">خلاصه پاسخ‌ها <span>${years(study().year)}</span></div>
        <h3>${num(d.sample)} پاسخ‌دهنده</h3>
        <table><thead><tr><th>پاسخ</th><th>تعداد</th><th>درصد</th></tr></thead>
        <tbody>${d.distribution.map(x=>`<tr><td>${esc(x.label)}</td><td>${num(x.n)}</td><td>${pct(x.n,valid)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th>پاسخ معتبر</th><td>${num(valid)}</td><td>${pct(valid,valid)}</td></tr></tfoot></table>
        <p>${valid?'درصدها بر اساس پاسخ‌های معتبر محاسبه شده‌اند.':'برای این انتخاب پاسخ معتبری ثبت نشده است.'}</p>
        <footer>بدون پاسخ: ${num(d.sample-valid)} <span>${num(number*2)}</span></footer>
    </section>`;
}

// Persian books advance by turning the left leaf over the spine toward the right.
function turn(html,direction) {
    const book=get('book');
    const old=book.querySelector(direction>0?'.left':'.right');
    const under=book.querySelector(direction>0?'.right':'.left');
    book.innerHTML=html;
    if(!direction || !old || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if(matchMedia('(max-width: 900px)').matches) {
        book.animate([{transform:'perspective(900px) rotateY('+direction*24+'deg)',opacity:.35},{transform:'none',opacity:1}],
            {duration:310,easing:'ease-out'});
        return;
    }
    const flap=document.createElement('div');
    flap.className='flap '+(direction>0?'forward':'backward');
    flap.setAttribute('aria-hidden','true');
    const back=book.querySelector(direction>0?'.right':'.left').cloneNode(true);
    flap.append(old,back);
    under.classList.add('under');
    under.setAttribute('aria-hidden','true');
    book.append(under,flap);
    flap.animate([{transform:'rotateY(0)'},{transform:'rotateY(' + (-180*direction) + 'deg)'}],
        {duration:550,easing:'ease-in-out'}).finished.then(()=>{
            under.remove();
            flap.remove();
        });
}

async function results(direction=0) {
    const id=++requestId, cross=get('cross').open, feedback=get('feedback');
    const params=new URLSearchParams({study_id:state.study,question_id:state.question,column_id:cross?state.column:0,
        province:state.province,gender:state.gender,residence:state.residence});
    get('export').disabled=true;
    get('book').setAttribute('aria-busy','true');
    get('matrix').replaceChildren();
    feedback.textContent='در حال دریافت نتایج…';
    try {
        const d=await api('analysis?'+params);
        if(id!==requestId) return;
        get('province').innerHTML=options(d.provinces,state.province,'همه');
        turn(spread(d,d.distribution.reduce((a,x)=>a+x.n,0)),direction);
        get('matrix').innerHTML=cross?matrix(d,pct):'';
        get('export').textContent=cross?'CSV متقاطع ↓':'دریافت CSV ↓';
        get('export').onclick=()=>exportCsv(d,cross);
        get('export').disabled=false;
        feedback.textContent='';
    } catch(error) {
        if(id!==requestId) return;
        get('book').replaceChildren();
        feedback.innerHTML=esc(error.message)+' <button class="pill">تلاش دوباره</button>';
        feedback.querySelector('button').onclick=()=>results();
    } finally {
        if(id===requestId) get('book').removeAttribute('aria-busy');
    }
}

document.querySelector('.survey-workspace').addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(button?.dataset.open) openStudy(Number(button.dataset.open));
    if(button?.dataset.question) go(Number(button.dataset.question));
});
document.addEventListener('keydown',event=>{
    if(state.view!=='book'||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey||
        event.target.closest('select,input,textarea,dialog,#top-banner')||document.querySelector('dialog[open]')) return;
    if(event.key==='ArrowLeft'||event.key==='ArrowRight') {
        event.preventDefault();
        step(event.key==='ArrowLeft'?1:-1);
    }
});
api('catalog').then(d=>{
    state.studies=d.studies;
    state.questions=d.questions;
    catalog();
}).catch(error=>{app.textContent=error.message;});
})();
