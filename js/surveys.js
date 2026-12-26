(() => {
'use strict';
const app=document.getElementById('survey-app'), state={view:'catalog',studies:[],questions:[],study:0,question:0,column:'',search:'',topic:'',year:''};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=x=>Number(x||0).toLocaleString('fa-IR');
const study=()=>state.studies.find(x=>x.id===state.study);
const questions=()=>state.questions.filter(x=>x.study_id===state.study);
const question=id=>questions().find(x=>x.id===id);
const options=(list,value,empty)=>`<option value="">${empty}</option>`+list.map(x=>`<option value="${esc(x)}" ${x===value?'selected':''}>${esc(x)}</option>`).join('');
async function api(path){const r=await fetch((window.API_BASE_URL||'')+'/api/surveys/'+path,{credentials:'include'});if(!r.ok)throw Error(r.status===403?'دسترسی به این بخش مجاز نیست.':r.status===401?'برای مشاهده پیمایش‌ها وارد حساب خود شوید.':'دریافت اطلاعات ممکن نشد.');return r.json()}
const backgrounds={province:'استان',gender:'جنسیت',residence:'محل سکونت'};
function matrix(d) {
    // Put background groups down the side so all provinces fit on one page.
    const group=backgrounds[state.column];
    const rows=group?d.columns:d.distribution;
    const columns=group?d.distribution:d.columns;
    const counts=new Map(d.matrix.map(cell=>[cell.row_id+':'+cell.column_id,cell.n]));
    if(!rows.length || !columns.length) return '<p>داده‌ای برای این مقایسه موجود نیست.</p>';
    return `<h3>${esc(question(state.question).text)}</h3>
        <p>درصدها بر اساس پاسخ‌های معتبر هر سطر محاسبه شده‌اند.</p>
        <div class="table-wrap"><table>
            <thead><tr><th>${group||'پاسخ'}</th>${columns.map(c=>`<th scope="col">${esc(c.label)}</th>`).join('')}<th>تعداد</th></tr></thead>
            <tbody>${rows.map(row=>{
                const cells=columns.map(c=>counts.get(group?c.id+':'+row.id:row.id+':'+c.id)||0);
                const total=cells.reduce((a,b)=>a+b,0);
                return `<tr><th scope="row">${esc(row.label)}</th>${cells.map(n=>`<td>${pct(n,total)}</td>`).join('')}<td>${num(total)}</td></tr>`;
            }).join('')}</tbody>
        </table></div>`;
}
const homeLink='<a class="workspace-return" href="../index.html">بازگشت به صفحه اصلی</a>';
const menu=document.getElementById('survey-menu');
const heading=document.querySelector('.survey-heading h1');
const get=id=>document.getElementById(id);
const years=y=>Number(y).toLocaleString('fa-IR',{useGrouping:false});
const pct=(n,total)=>total?num(Number((100*n/total).toFixed(1)))+'٪':'—';
let requestId=0;
let chartView='bars';
function title(text) {
    heading.textContent=text;
    heading.focus({preventScroll:true});
    window.scrollTo(0,0);
}

function catalog() {
    finishTurn?.();
    ++requestId;
    state.view='catalog';
    title('فهرست پیمایش‌ها');
    menu.innerHTML=`${homeLink}
        <details id="catalog-search" ${window.innerWidth>767?'open':''}>
            <summary>جستجوی پیمایش</summary>
            <div class="catalog-fields">
                <input aria-label="جستجوی پیمایش" id="search" type="search" placeholder="نام پیمایش یا موضوع…" value="${esc(state.search)}">
                <select aria-label="موضوع" id="topic">${options([...new Set(state.studies.map(s=>s.topic))],state.topic,'همه موضوع‌ها')}</select>
                <select aria-label="سال" id="year">${options([...new Set(state.studies.map(s=>String(s.year)))],state.year,'همه سال‌ها')}</select>
            </div>
        </details>`;
    app.innerHTML='<div class="shelf"></div>';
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
    finishTurn?.();
    Object.assign(state,{study:id,view:'book',column:''});
    const list=questions(), s=study();
    title(s.title);
    menu.innerHTML=`${homeLink}
        <button id="catalog">فهرست پیمایش‌ها</button>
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
    app.innerHTML=`<div class="pager">
        <button id="prev" aria-keyshortcuts="ArrowRight">→ قبلی</button>
        <span id="position" aria-live="polite"></span>
        <button id="next" aria-keyshortcuts="ArrowLeft">بعدی ←</button>
    </div>
    <div id="book" data-chart="${chartView}" aria-label="گزارش پیمایش"></div>
    <div id="feedback" role="status"></div>
    <details class="supplement" id="cross">
        <summary>تحلیل متقاطع</summary>
        <label>مقایسه با<select id="column"></select></label>
        <div id="matrix"></div>
    </details>
    <details class="supplement"><summary>درباره پیمایش</summary>
        <p>${years(s.year)} · ${esc(s.scope)} · ${num(s.sample_size)} پاسخ‌دهنده در محدوده دسترسی شما</p>
        <p>${esc(s.description)}</p><p>${esc(s.methodology)}</p>
    </details>`;
    get('prev').onclick=()=>step(-1);
    get('next').onclick=()=>step(1);
    get('book').onclick=event=>{
        const button=event.target.closest('[data-view]');
        if(!button) return;
        chartView=button.dataset.view;
        get('book').dataset.chart=chartView;
        get('book').querySelectorAll('[data-view]').forEach(item=>{
            item.setAttribute('aria-pressed',String(item.dataset.view===chartView));
        });
    };
    get('column').onchange=event=>{
        state.column=event.target.value;
        results();
    };
    get('cross').ontoggle=event=>{
        if(event.target===get('cross') && event.target.open) results();
    };
    let start;
    get('book').ontouchstart=e=>{start=e.touches.length===1?e.touches[0]:null;};
    get('book').ontouchend=e=>{
        if(!start) return;
        const end=e.changedTouches[0], dx=end.clientX-start.clientX;
        if(Math.abs(dx)>60 && Math.abs(dx)>2*Math.abs(end.clientY-start.clientY)) step(Math.sign(dx));
        start=null;
    };
    go(list[0].id,'initial');
}

function step(delta) {
    const list=questions(), target=list[list.findIndex(q=>q.id===state.question)+delta];
    if(target) go(target.id,'pager');
}

function go(id,source) {
    const first=source==='initial';
    const list=questions(), index=list.findIndex(q=>q.id===id);
    if(index<0 || (!first && id===state.question)) return;
    const direction=first?0:Math.sign(index-list.findIndex(q=>q.id===state.question));
    state.question=id;
    const others=list.filter(q=>q.id!==id);
    if(!state.column || state.column===String(id)) state.column=others.length?String(others[0].id):'province';
    get('column').innerHTML=(others.length?`<optgroup label="پرسش‌های پیمایش">
        ${others.map(q=>`<option value="${q.id}">${esc(q.text)}</option>`).join('')}</optgroup>`:'')+
        `<optgroup label="پرسش‌های زمینه‌ای">
        ${Object.entries(backgrounds).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</optgroup>`;
    get('column').value=state.column;
    get('prev').disabled=index===0;
    get('next').disabled=index===list.length-1;
    get('position').textContent='پرسش '+num(index+1)+' از '+num(list.length);
    menu.querySelectorAll('[data-question]').forEach(button=>{
        if(Number(button.dataset.question)===id) button.setAttribute('aria-current','page');
        else button.removeAttribute('aria-current');
    });
    if(window.innerWidth<=767) get('contents').open=false;
    if(source==='contents' && get('book').getBoundingClientRect().top<140) {
        window.scrollBy(0,get('book').getBoundingClientRect().top-150);
    }
    results(direction);
}

function pieChart(rows,total) {
    if(!total) return '<div class="pie-view">پاسخ معتبری برای نمایش وجود ندارد.</div>';
    const palette=['var(--brand-forest)','var(--brand-copper)','#839dba','#d8b15d','#829e78','#93647e','#517b81'];
    const color=i=>palette[i%palette.length];
    let count=0;
    const slices=rows.map(({n},i)=>{
        const from=count;
        count+=n;
        return `${color(i)} ${100*from/total}% ${100*count/total}%`;
    });
    return `<div class="pie-view">
        <div class="pie-disc" aria-hidden="true" style="background:conic-gradient(${slices.join(',')})"></div>
        <ul>${rows.map((row,i)=>`<li><i style="background:${color(i)}"></i>
            <span>${esc(row.label)}</span><b>${pct(row.n,total)}</b></li>`).join('')}</ul>
    </div>`;
}

function spread(d,valid) {
    const q=question(state.question), list=questions(), number=list.indexOf(q)+1;
    return `<section class="leaf right">
        <div class="running">پرسش ${num(number)} · ${esc(q.group_name)}
            <div class="chart-choice" role="group" aria-label="نوع نمودار">
                <button data-view="bars" aria-pressed="${chartView==='bars'}" title="نمودار میله‌ای" aria-label="نمودار میله‌ای">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3v18M17 6H5m12 6H9m8 6H3"/></svg>
                </button>
                <button data-view="pie" aria-pressed="${chartView==='pie'}" title="نمودار دایره‌ای" aria-label="نمودار دایره‌ای">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a9 9 0 1 0 11 11H10ZM14 2v8h8a9 9 0 0 0-8-8Z"/></svg>
                </button>
            </div>
        </div>
        <h2>${esc(q.text)}</h2>
        <div class="bars">${d.distribution.map(x=>`<div>
            <div class="bar-label"><span>${esc(x.label)}</span><b>${pct(x.n,valid)}</b></div>
            <div class="track"><div style="width:${valid?100*x.n/valid:0}%"></div></div>
        </div>`).join('')}</div>
        ${pieChart(d.distribution,valid)}
        <footer>توزیع پاسخ‌ها · <bdi>${esc(q.code)}</bdi> <span>${num(number*2-1)}</span></footer>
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

// A sheet is a chain of narrow, fixed-width panels. Integrating their tangent
// angles keeps the spine pinned and the paper length constant throughout the turn.
let finishTurn;
function turn(html,direction) {
    const book=get('book');
    finishTurn?.();
    const previous=[...book.children];
    const startHeight=book.offsetHeight;
    book.innerHTML=html;
    if(!direction || previous.length!==2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const single=matchMedia('(max-width: 900px)').matches;
    const width=book.getBoundingClientRect().width;
    const endHeight=book.offsetHeight;
    const pageWidth=single?width:width/2;
    const side=single?1:direction;
    const spine=single?width:pageWidth;
    const current=[...book.children];
    const layer=document.createElement('div');
    layer.className='flap';
    layer.inert=true;
    layer.setAttribute('aria-hidden','true');
    layer.style.perspective=Math.max(1500,pageWidth*4.8)+'px';
    layer.style.perspectiveOrigin=spine+'px 42%';
    layer.style.setProperty('--across',side>0?'to left':'to right');
    layer.style.setProperty('--return',side>0?'to right':'to left');

    // On small screens the whole result is one page, turning at its right edge.
    const source=single?(direction>0?previous:current):[previous[direction>0?1:0]];
    const target=single?[]:[current[direction>0?0:1]];
    const beneath=single?(direction<0?previous:[]):[previous[direction>0?0:1]];
    const base=document.createElement('div');
    base.className='under';
    base.style.width=pageWidth+'px';
    base.style.left=(side>0?width-pageWidth:0)+'px';
    base.append(...beneath);
    const shadow=document.createElement('div');
    shadow.className='paper-shadow';
    layer.append(base,shadow);

    const count=single?12:20;
    const length=pageWidth/count;
    function face(pages,offset,reverse) {
        const surface=document.createElement('div');
        surface.className=reverse?'face verso':'face';
        const content=document.createElement('div');
        content.className='print';
        content.style.width=pageWidth+'px';
        content.style.left=-offset+'px';
        content.append(...pages.map(page=>page.cloneNode(true)));
        surface.append(content);
        return surface;
    }
    const panels=[];
    for(let i=0;i<count;i++) {
        const panel=document.createElement('div');
        panel.className='paper-panel';
        // Slight overlap prevents hairlines from fractional pixel rounding.
        const size=length+(i===count-1?0:1.2);
        panel.style.width=size+'px';
        panel.style.left=spine+'px';
        const offset=side>0?pageWidth-i*length-size:i*length;
        panel.append(face(source,offset,false));
        if(!single) panel.append(face(target,pageWidth-offset-size,true));
        panels.push({panel,anchor:side>0?size:0});
        layer.append(panel);
    }
    book.append(layer);
    let frame;
    function finish() {
        cancelAnimationFrame(frame);
        layer.remove();
        book.style.height='';
        book.classList.remove('turning');
        window.removeEventListener('resize',finish);
        finishTurn=null;
    }
    finishTurn=finish;
    book.classList.add('turning');
    window.addEventListener('resize',finish);
    const duration=single?550:830;
    let start;
    function draw(now) {
        if(!layer.isConnected) return finish();
        start??=now;
        const t=Math.max(0,Math.min(1,(now-start)/duration));
        if(t===1) return finish();
        const ease=t*t*(3-2*t);
        const progress=single && direction<0?1-ease:ease;
        const lift=Math.sin(Math.PI*progress);
        const angle=progress*Math.PI*(single ? .68 : 1);
        const tangent=u=>angle+lift*(1.55*u*u-.52);
        const shade=a=>Math.max(0,.24*Math.sin(a)-.055*lift*Math.cos(a));
        book.style.height=(startHeight+(endHeight-startHeight)*ease)+'px';
        let x=0,z=0,near=shade(tangent(0));
        for(let i=0;i<count;i++) {
            // The free edge leads the bound edge. The bend relaxes as the
            // paper touches the stack, with a shallower curve near the binding.
            const a=tangent((i+.5)/count);
            const cos=Math.cos(a),sin=Math.sin(a);
            const {panel,anchor}=panels[i];
            const tx=-side*x-anchor*cos, tz=z+anchor*sin;
            panel.style.transform='translate3d('+tx+'px,0,'+tz+'px) rotateY('+(side*a)+'rad)';
            panel.style.setProperty('--near',near);
            near=shade(tangent((i+1)/count));
            panel.style.setProperty('--far',near);
            x+=length*cos;
            z+=length*sin;
        }
        const spread=Math.max(0,z*.28);
        shadow.style.width=(Math.abs(x)+spread*2)+'px';
        shadow.style.transform='translateX('+(spine+Math.min(0,-side*x)-spread)+'px)';
        shadow.style.opacity=.32*lift;
        frame=requestAnimationFrame(draw);
    }
    draw(performance.now());
}
async function results(direction=0) {
    const id=++requestId, cross=get('cross').open, feedback=get('feedback');
    const params=new URLSearchParams({study_id:state.study,question_id:state.question});
    if(cross) params.set(backgrounds[state.column]?'background':'column_id',state.column);
    get('book').setAttribute('aria-busy','true');
    feedback.textContent='در حال دریافت نتایج…';
    try {
        const d=await api('analysis?'+params);
        if(id!==requestId) return;
        turn(spread(d,d.distribution.reduce((a,x)=>a+x.n,0)),direction);
        get('matrix').innerHTML=cross?matrix(d):'';
        feedback.textContent='';
    } catch(error) {
        if(id!==requestId) return;
        finishTurn?.();
        get('book').replaceChildren();
        get('matrix').replaceChildren();
        feedback.innerHTML=esc(error.message)+' <button class="pill">تلاش دوباره</button>';
        feedback.querySelector('button').onclick=()=>results();
    } finally {
        if(id===requestId) get('book').removeAttribute('aria-busy');
    }
}

document.querySelector('.survey-workspace').addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(button?.dataset.open) openStudy(Number(button.dataset.open));
    if(button?.dataset.question) go(Number(button.dataset.question),'contents');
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
