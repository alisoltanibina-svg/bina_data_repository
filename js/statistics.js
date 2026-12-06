// Map-first statistical yearbooks; values are kept as decimal strings in details/exports.
function formatStatValue(value) {
    if (value === null || value === undefined) return '—';
    const [integer,fraction]=String(value).split('.');
    return toFa(integer.replace(/\B(?=(\d{3})+(?!\d))/g,'٬')+(fraction?'٫'+fraction:''));
}
(function () {
    const $=id=>document.getElementById(id);
    const labels={national:'کشور',province:'استان',county:'شهرستان',district:'بخش',settlement:'شهر و روستا'};
    const notes={national:'مرز ایران و کشورهای پیرامون',province:'فقط مرز استان‌ها در داخل ایران',county:'مرز شهرستان‌ها',district:'مرز بخش‌ها',settlement:'نمایش موقعیت شهرها به صورت نقطه‌ای'};
    const dimensionLabels={province:'استان',county:'شهرستان',shahrestan:'شهرستان',district:'بخش',bakhsh:'بخش',city:'شهر',village:'روستا',roosta:'روستا',sex:'جنسیت',residence:'محل سکونت',age:'سن'};
    const preferencesKey='bina-statistics-map-settings-v1';
    function savedMapSettings(){try{return normalizeStatisticsMapSettings(JSON.parse(localStorage.getItem(preferencesKey) || 'null'));}catch(_){return normalizeStatisticsMapSettings(null);}}
    const state={catalog:[],selected:null,metadata:null,level:'national',year:'',filters:{},config:null,data:null,mapSettings:savedMapSettings()};
    let viewer,selectionGeneration=0,dataGeneration=0,selectionController,dataController,retry,layerPromise=Promise.resolve();
    let panelOpen=!matchMedia('(max-width:767px)').matches;
    let mapTab='level';
    function setMapTab(tab,focus=false){
        mapTab=tab;
        for(const name of ['level','settings']){
            const active=name===tab,button=$('stat-'+name+'-tab');
            button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;
            $('stat-'+name+'-panel').hidden=!active;
        }
        if(focus)$('stat-'+tab+'-tab').focus();
    }
    function renderMapSettings(){for(const input of document.querySelectorAll('[data-map-setting]'))input.checked=state.mapSettings[input.dataset.mapSetting];}
    function applyMapSettings(){
        viewer?.setMapSettings(state.mapSettings);renderMapSettings();
        try{localStorage.setItem(preferencesKey,JSON.stringify(state.mapSettings));}catch(_){}
    }
    function setLayersOpen(open,focus=false) {
        $('stat-layers-popover').hidden=!open;
        $('stat-layers-toggle').setAttribute('aria-expanded',String(open));
        if(focus)(open?mapTab==='settings'?$('stat-settings-panel').querySelector('input'):$('stat-levels').querySelector('[aria-pressed="true"]'):$('stat-layers-toggle'))?.focus();
    }
    function setPanel(open,focus=false) {
        panelOpen=open;$('stat-panel').hidden=!open;$('stat-panel').inert=!open;
        $('stat-panel-open').hidden=open;
        $('stat-panel-open').setAttribute('aria-expanded',String(open));
        $('stat-panel-close').setAttribute('aria-expanded',String(open));
        viewer?.panelChanged();
        if(focus)(open?$('stat-panel-close'):$('stat-panel-open')).focus();
    }
    function status(text) {$('stat-status-text').textContent=text;}
    function clear() {
        state.data=null;viewer?.clear();$('stat-legend').hidden=true;$('stat-feature').hidden=true;
        $('stat-export').disabled=true;$('stat-data-note').textContent='';
    }
    function error(err,action) {
        if(err.name==='AbortError')return;
        $('stat-error-text').textContent=err.message || 'دریافت اطلاعات انجام نشد.';
        $('stat-error').hidden=false;retry=action;
        $('stat-data-status').dataset.state='error';$('stat-summary').textContent='دریافت داده‌ها انجام نشد.';
        status('دریافت اطلاعات انجام نشد؛ دوباره تلاش کنید.');
        $('stat-map').setAttribute('aria-busy','false');
    }
    async function request(endpoint,params=new URLSearchParams(),signal,blob=false) {
        const response=await dashboardFetch(`${window.API_BASE_URL}/api/statistics/${endpoint}?${params}`,{credentials:'include',signal});
        if(response.status===401 || response.status===403) {
            setAuthNext({page:'statistics',search:location.search});location.replace(authLoginUrl());
            throw new Error('برای مشاهده داده‌ها وارد حساب خود شوید.');
        }
        if(!response.ok) {
            let detail;try {detail=(await response.json()).detail;}catch(_){}
            throw new Error(typeof detail==='string'?detail:detail?.message || 'دریافت اطلاعات انجام نشد.');
        }
        return blob?response.blob():response.json();
    }
    function params() {
        const result=new URLSearchParams(state.selected || {});result.set('level',state.level);
        if(state.year)result.set('year',state.year);
        result.set('filters',JSON.stringify(state.filters));return result;
    }
    function updateUrl() {
        if(!state.selected)return;
        history.replaceState(null,'',`${location.pathname}?${params()}`);$('stat-share').disabled=false;
    }
    function option(value,label) {const item=document.createElement('option');item.value=value;item.textContent=label;return item;}
    function renderCatalog() {
        const normalize=value=>value.replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/\u200c/g,'');
        const books=[...new Set(state.catalog.map(item=>item.book))];
        function choices(id,items,current,empty){
            const select=$(id);select.replaceChildren(...(items.length?items.map(value=>option(value,value)):[option('',empty)]));
            select.disabled=!items.length;select.value=items.includes(current)?current:items[0] || '';select.title=select.value;
        }
        choices('stat-book',books,state.selected?.book,'هنوز کتابی ثبت نشده است');
        const tables=[...new Set(state.catalog.filter(item=>item.book===$('stat-book').value).map(item=>item.table))];
        choices('stat-table',tables,state.selected?.table,'جدولی برای این کتاب وجود ندارد');
        const statistics=state.catalog.filter(item=>item.book===$('stat-book').value && item.table===$('stat-table').value).map(item=>item.stat_name);
        choices('stat-statistic',statistics,state.selected?.stat_name,'آماری برای این جدول وجود ندارد');
        $('stat-change').disabled=!state.catalog.length;
        const query=normalize($('stat-search').value.trim()),terms=query.split(/\s+/).filter(Boolean);
        $('stat-search-clear').hidden=!query;$('stat-catalog').hidden=!query;$('stat-catalog').replaceChildren();
        if(!query){$('stat-catalog-count').textContent=`${toFa(books.length)} کتاب · ${toFa(state.catalog.length)} آمار`;return;}
        const matches=state.catalog.filter(item=>terms.every(term=>normalize([item.book,item.table,item.stat_name].join(' ')).includes(term)));
        $('stat-catalog-count').textContent=matches.length>20?`${toFa(matches.length)} نتیجه · نمایش ${toFa(20)} مورد نخست`:`${toFa(matches.length)} نتیجه پیدا شد`;
        for(const item of matches.slice(0,20)){
            const button=document.createElement('button');button.type='button';button.className='stat-search-result';
            const title=document.createElement('span');title.textContent=item.stat_name;
            const context=document.createElement('small');context.textContent=`${item.book} / ${item.table}`;
            button.append(title,context);button.setAttribute('aria-current',String(!!state.selected && ['book','table','stat_name'].every(key=>state.selected[key]===item[key])));
            button.addEventListener('click',()=>{$('stat-search').value='';$('stat-catalog-section').open=false;selectStat(item);});
            $('stat-catalog').append(button);
        }
        if(!matches.length){const empty=document.createElement('p');empty.className='stat-search-empty';empty.textContent='آماری با این نام پیدا نشد. واژهٔ دیگری را امتحان کنید.';$('stat-catalog').append(empty);}
    }
    function renderFilterSummary(){
        const count=Object.keys(state.filters).length;
        $('stat-filter-count').hidden=!count;$('stat-filter-count').textContent=toFa(count)+' فعال';
        $('stat-reset').disabled=!count;
        $('stat-filters-section').hidden=!(state.metadata?.filters[state.level] || []).length;
    }
    function renderFilters() {
        $('stat-filters').replaceChildren();
        for(const filter of state.metadata?.filters[state.level] || []) {
            const label=document.createElement('label');label.textContent=dimensionLabels[filter.name] || filter.name;
            const select=document.createElement('select');select.dataset.dimension=filter.name;
            select.append(option('','همه موارد'));
            for(const item of filter.values)select.append(option(item.value,item.label));
            select.value=state.filters[filter.name] || '';
            select.addEventListener('change',()=>{
                if(select.value)state.filters[filter.name]=select.value;else delete state.filters[filter.name];
                renderFilterSummary();loadData();
            });label.append(select);$('stat-filters').append(label);
        }
        renderFilterSummary();
    }
    function renderControls() {
        const years=state.metadata?.years || [];
        $('stat-year').replaceChildren(...years.map(year=>option(year,toFa(year))));$('stat-year').value=state.year;
        $('stat-controls').hidden=!years.length;$('stat-timeline').hidden=!years.length;
        $('stat-year-slider').max=Math.max(0,years.length-1);$('stat-year-slider').value=Math.max(0,years.map(String).indexOf(state.year));
        $('stat-year-current').textContent=toFa(state.year);
        $('stat-context-level').textContent=labels[state.level];$('stat-context-year').hidden=!state.year;
        $('stat-context-year').textContent='سال '+toFa(state.year);
        $('stat-year-prev').disabled=years.map(String).indexOf(state.year)<=0;
        $('stat-year-next').disabled=years.map(String).indexOf(state.year)>=years.length-1;
        for(const button of $('stat-levels').querySelectorAll('button')) {
            const active=state.level===button.dataset.level;
            button.setAttribute('aria-pressed',String(active));
            button.classList.toggle('no-observations',!!state.metadata && !state.metadata.levels.includes(button.dataset.level));
            button.title=state.metadata && !state.metadata.levels.includes(button.dataset.level)?'در این سطح داده‌ای ثبت نشده است.':notes[button.dataset.level];
        }
        const layer=state.config?.layers[state.level];
        $('stat-layers-toggle').title=`لایه‌ها و تنظیمات نقشه: ${labels[state.level]}`;
        $('stat-layers-toggle').setAttribute('aria-label',`لایه‌ها و تنظیمات نقشه: ${labels[state.level]}`);
        $('stat-level-note').textContent=layer?.geometry_type==='Point'?`${toFa(layer.count)} نقطه شهر؛ اندازه نقاط نشان‌دهنده مقدار آمار است.`:notes[state.level];renderFilters();
    }
    async function showLevel() {
        if(!state.config || !viewer)return;
        $('stat-feature').hidden=true;
        const level=state.level;
        layerPromise=viewer.showLevel(level,state.config);
        try {
            const available=await layerPromise;
            if(level!==state.level)return;
            if(!available && !state.config.layers[level]?.available) {
                $('stat-level-note').textContent='لایه موقعیت شهرها و روستاها هنوز آماده نشده است.';
                status('موقعیت شهرها و روستاها هنوز آماده نشده است.');
            }
        }catch(err){error(err,async()=>{await showLevel();await loadData();});}
    }
    async function selectStat(item,initial=null) {
        const generation=++selectionGeneration;++dataGeneration;
        selectionController?.abort();dataController?.abort();selectionController=new AbortController();
        state.selected={book:item.book,table:item.table,stat_name:item.stat_name};state.metadata=null;state.filters={};state.year='';
        clear();$('stat-error').hidden=true;$('stat-search').value='';renderCatalog();renderControls();
        $('stat-data-status').dataset.state='loading';$('stat-summary').textContent='در حال دریافت اطلاعات آمار…';$('stat-context-year').hidden=true;
        $('stat-title').textContent=item.stat_name;$('stat-breadcrumb').textContent=item.book;
        $('stat-subtitle').textContent=item.table;status('در حال دریافت سال‌ها و تفکیک‌ها…');
        try {
            const metadata=await request('selection',new URLSearchParams(state.selected),selectionController.signal);
            if(generation!==selectionGeneration)return;
            state.metadata=metadata;
            if(initial && labels[initial.get('level')])state.level=initial.get('level');
            else if(!metadata.levels.includes(state.level) && metadata.levels.length)state.level=metadata.levels[0];
            const requested=initial?.get('year') || initial?.get('year_to');
            state.year=metadata.years.map(String).includes(requested)?requested:String(metadata.years.at(-1) || '');
            if(initial)try {
                const filters=JSON.parse(initial.get('filters') || '{}');
                for(const filter of metadata.filters[state.level] || [])
                    if(filter.values.some(item=>item.value===filters?.[filter.name]))state.filters[filter.name]=filters[filter.name];
            }catch(_){}
            renderControls();await showLevel();
            if(generation!==selectionGeneration)return;
            updateUrl();await loadData();
        }catch(err){if(generation===selectionGeneration)error(err,()=>selectStat(item,initial));}
    }
    function renderLegend(bins) {
        $('stat-legend-rows').replaceChildren();$('stat-legend').hidden=!bins.length;
        const sizes=bins[0]?.type==='size';
        $('stat-legend-title').textContent=`${sizes?'اندازه نقاط':'راهنمای مقدار'} · ${toFa(state.year)}`;
        $('stat-legend-note').textContent=sizes?'اندازه بر پایه قدرمطلق مقدار؛ مقدار ثبت‌نشده با «—» مشخص است.':'خاکستری: بدون داده یا چند مقدار';
        const formatter=new Intl.NumberFormat('fa-IR',{maximumFractionDigits:2});
        for(const bin of bins) {
            const row=document.createElement('div');row.className='stat-legend-row'+(sizes?' stat-size-legend-row':'');
            const color=document.createElement('i');color.style.backgroundColor=bin.color;
            if(sizes){color.style.width=2*bin.radius+'px';color.style.height=2*bin.radius+'px';}
            const text=document.createElement('span');text.textContent=sizes?formatter.format(bin.value):bin.label!=null?formatStatValue(bin.label):`${formatter.format(bin.min)} — ${formatter.format(bin.max)}`;
            row.append(color,text);$('stat-legend-rows').append(row);
        }
    }
    async function loadData() {
        const generation=++dataGeneration;dataController?.abort();dataController=new AbortController();
        clear();updateUrl();$('stat-error').hidden=true;
        if(!state.selected || !state.year) {
            status('برای نمایش داده‌ها یک آمار دارای مشاهده انتخاب کنید.');$('stat-summary').textContent='در این آمار هنوز مشاهده‌ای ثبت نشده است.';$('stat-data-status').dataset.state='empty';return;
        }
        status('در حال دریافت داده‌های نقشه…');$('stat-map').setAttribute('aria-busy','true');
        $('stat-data-status').dataset.state='loading';$('stat-summary').textContent='در حال به‌روزرسانی نقشه…';
        try {
            const data=await request('map-data',params(),dataController.signal);
            await layerPromise;if(generation!==dataGeneration)return;
            state.data=data;renderLegend(viewer.setValues(data));
            $('stat-data-status').dataset.state=data.matched?'ready':'empty';
            $('stat-export').disabled=!data.observations;
            const pointLayer=state.config.layers[state.level]?.geometry_type==='Point';
            $('stat-summary').textContent=`${toFa(data.matched)} ${pointLayer?'نقطه':'ناحیه'} دارای داده · ${toFa(data.observations)} مشاهده · ${labels[state.level]}`;
            const messages=[];
            if(data.ambiguous)messages.push(`${toFa(data.ambiguous)} ناحیه چند مقدار دارد؛ تفکیک‌ها را انتخاب کنید. هیچ مقداری با هم جمع نشده است.`);
            if(data.unmatched && data.boundaries_available)messages.push(`${toFa(data.unmatched)} مشاهده با ${pointLayer?'موقعیت‌ها':'مرزها'} تطبیق داده نشد.`);
            if(!data.boundaries_available)messages.push('لایه موقعیت شهرها و روستاها هنوز آماده نشده است.');
            $('stat-data-note').textContent=messages.join(' ');
            status(!data.boundaries_available?'لایه موقعیت این سطح هنوز آماده نشده است.':data.ambiguous?pointLayer?'برای نمایش اندازه نقاط، تفکیک‌ها را محدود کنید.':'برای رنگ‌آمیزی نقشه، تفکیک‌ها را محدود کنید.':data.matched?`${labels[state.level]} · سال ${toFa(state.year)} · ${toFa(data.matched)} ${pointLayer?'نقطه':'ناحیه'}`:pointLayer?`${toFa(state.config.layers[state.level].count)} نقطه شهر · بدون داده برای این انتخاب`:'برای این سال و سطح، داده قابل نمایش وجود ندارد.');
        }catch(err){if(generation===dataGeneration)error(err,()=>selectStat(state.selected,new URLSearchParams(location.search)));}
        finally{if(generation===dataGeneration)$('stat-map').setAttribute('aria-busy','false');}
    }
    function selectFeature(props,result) {
        $('stat-feature-name').textContent=props.name;$('stat-feature-level').textContent=labels[state.level];
        $('stat-feature-value').textContent=result?.status==='ambiguous'?'چند مقدار':formatStatValue(result?.value);
        $('stat-feature-detail').textContent=result?.status==='ambiguous'?'برای مشاهده مقدار دقیق، یک ترکیب از تفکیک‌ها را انتخاب کنید.':`${state.selected?.stat_name || 'داده‌ای انتخاب نشده است'}${state.year?' · '+toFa(state.year):''}`;
        $('stat-feature').hidden=false;
    }
    async function init() {
        try {
            if(typeof L==='undefined')throw new Error('بارگذاری ابزار نقشه انجام نشد. صفحه را دوباره بارگذاری کنید.');
            const [mapResponse,styleResponse]=await Promise.all([
                dashboardFetch(`${window.API_BASE_URL}/api/maps/config?engine=vector`,{credentials:'include',cache:'no-store'}),
                fetch('https://static.neshan.org/sdk/maplibre/styles/light.json',{credentials:'omit',signal:AbortSignal.timeout(15000)})]);
            if(mapResponse.status===401 || mapResponse.status===403){
                setAuthNext({page:'statistics',search:location.search});location.replace(authLoginUrl());return;
            }
            if(!mapResponse.ok)throw new Error('تنظیمات نقشه نشان دریافت نشد. دوباره تلاش کنید.');
            if(!styleResponse.ok)throw new Error('سبک نقشه نشان دریافت نشد. دوباره تلاش کنید.');
            const [mapConfig,baseStyle]=await Promise.all([mapResponse.json(),styleResponse.json()]);
            if(typeof mapConfig.key!=='string' || !mapConfig.key.trim())throw new Error('کلید نقشه نشان تنظیم نشده است.');
            viewer=new StatisticsMap({formatValue:formatStatValue,onSelect:selectFeature,isPanelOpen:()=>panelOpen,config:mapConfig,baseStyle,mapSettings:state.mapSettings});
            await viewer.ready;
            state.config=await request('boundaries');
            setPanel(panelOpen);
            const initial=new URLSearchParams(location.search);
            $('stat-catalog-section').open=!initial.has('stat_name');
            $('stat-change').setAttribute('aria-expanded',String($('stat-catalog-section').open));
            if(labels[initial.get('level')])state.level=initial.get('level');
            await showLevel();renderControls();
            const catalog=await request('catalog');state.catalog=catalog.items;renderCatalog();
            if(!state.catalog.length){status('یک آمار را پس از ثبت کتاب‌ها انتخاب کنید.');$('stat-summary').textContent='هنوز آمارنامه‌ای منتشر نشده است.';$('stat-data-status').dataset.state='empty';return;}
            const item=state.catalog.find(item=>['book','table','stat_name'].every(key=>item[key]===initial.get(key))) || state.catalog[0];
            await selectStat(item,initial);
        }catch(err){error(err,()=>location.reload());}
    }
    $('stat-panel-open').addEventListener('click',()=>setPanel(true,true));
    $('stat-panel-close').addEventListener('click',()=>setPanel(false,true));
    $('stat-search').addEventListener('input',renderCatalog);
    $('stat-search-clear').addEventListener('click',()=>{$('stat-search').value='';renderCatalog();$('stat-search').focus();});
    $('stat-search').addEventListener('keydown',event=>{
        if(event.key==='ArrowDown' || event.key==='Enter'){
            const first=$('stat-catalog').querySelector('button');if(!first)return;
            event.preventDefault();if(event.key==='Enter')first.click();else first.focus();
        }else if(event.key==='Escape'){$('stat-search').value='';renderCatalog();}
    });
    $('stat-catalog').addEventListener('keydown',event=>{
        const buttons=[...$('stat-catalog').querySelectorAll('button')],index=buttons.indexOf(document.activeElement);
        if(event.key==='ArrowDown' || event.key==='ArrowUp'){event.preventDefault();buttons[(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
        if(event.key==='Escape'){$('stat-search').value='';renderCatalog();$('stat-search').focus();}
    });
    $('stat-change').addEventListener('click',()=>{$('stat-catalog-section').open=true;$('stat-book').focus();});
    $('stat-catalog-section').addEventListener('toggle',()=>$('stat-change').setAttribute('aria-expanded',String($('stat-catalog-section').open)));
    $('stat-book').addEventListener('change',()=>{const item=state.catalog.find(item=>item.book===$('stat-book').value);if(item)selectStat(item);});
    $('stat-table').addEventListener('change',()=>{const item=state.catalog.find(item=>item.book===$('stat-book').value && item.table===$('stat-table').value);if(item)selectStat(item);});
    $('stat-statistic').addEventListener('change',()=>{const item=state.catalog.find(item=>item.book===$('stat-book').value && item.table===$('stat-table').value && item.stat_name===$('stat-statistic').value);if(item)selectStat(item);});
    $('stat-retry').addEventListener('click',()=>retry?.());
    $('stat-fit').addEventListener('click',()=>viewer?.fit());
    $('stat-zoom-in').addEventListener('click',()=>viewer?.zoomIn());
    $('stat-zoom-out').addEventListener('click',()=>viewer?.zoomOut());
    $('stat-layers-toggle').addEventListener('click',()=>setLayersOpen($('stat-layers-popover').hidden,true));
    $('stat-layers-close').addEventListener('click',()=>setLayersOpen(false,true));
    for(const name of ['level','settings'])$('stat-'+name+'-tab').addEventListener('click',()=>setMapTab(name));
    document.querySelector('.stat-map-tabs').addEventListener('keydown',event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();setMapTab(event.key==='Home'?'level':event.key==='End'?'settings':mapTab==='level'?'settings':'level',true);
    });
    for(const input of document.querySelectorAll('[data-map-setting]'))input.addEventListener('change',()=>{
        state.mapSettings[input.dataset.mapSetting]=input.checked;applyMapSettings();
    });
    $('stat-settings-reset').addEventListener('click',()=>{state.mapSettings=normalizeStatisticsMapSettings(null);applyMapSettings();});
    document.addEventListener('pointerdown',event=>{
        if(!$('stat-layers-popover').hidden && !event.target.closest('.stat-layer-control'))setLayersOpen(false);
    });
    document.addEventListener('keydown',event=>{
        if(event.key==='Escape' && !$('stat-layers-popover').hidden){event.preventDefault();setLayersOpen(false,true);}
    });
    $('stat-feature-close').addEventListener('click',()=>{$('stat-feature').hidden=true;});
    $('stat-levels').addEventListener('click',async event=>{
        const button=event.target.closest('button[data-level]');if(!button)return;
        setLayersOpen(false,true);
        if(button.dataset.level===state.level)return;
        ++dataGeneration;dataController?.abort();state.level=button.dataset.level;state.filters={};clear();renderControls();
        await showLevel();await loadData();
    });
    function selectYear(year){state.year=String(year);renderControls();loadData();}
    $('stat-year').addEventListener('change',()=>selectYear($('stat-year').value));
    $('stat-year-slider').addEventListener('input',()=>{const year=state.metadata?.years[Number($('stat-year-slider').value)];if(year!=null)selectYear(year);});
    for(const [id,direction] of [['stat-year-prev',-1],['stat-year-next',1]])$(id).addEventListener('click',()=>{
        const years=state.metadata?.years || [];const index=years.map(String).indexOf(state.year)+direction;if(years[index]!=null)selectYear(years[index]);
    });
    $('stat-reset').addEventListener('click',()=>{state.filters={};renderControls();loadData();});
    $('stat-share').addEventListener('click',async()=>{
        try{await navigator.clipboard.writeText(location.href);showNotice('پیوند انتخاب شما کپی شد.');}
        catch(_){showNotice('نشانی صفحه را از نوار مرورگر کپی کنید.');}
    });
    $('stat-export').addEventListener('click',async()=>{
        $('stat-export').disabled=true;
        try{
            const selected=params();selected.delete('year');selected.set('year_from',state.year);selected.set('year_to',state.year);
            const blob=await request('export',selected,undefined,true);const url=URL.createObjectURL(blob),anchor=document.createElement('a');
            anchor.href=url;anchor.download='statistics.csv';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        }catch(err){showNotice(err.message);}finally{$('stat-export').disabled=!state.data?.observations;}
    });
    renderMapSettings();setPanel(panelOpen);onReady(init);
})();
