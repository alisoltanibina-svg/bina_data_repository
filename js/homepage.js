// Public Atlas summaries and session-scoped Explorer suggestions.
(() => {
    'use strict';
    const home = document.querySelector('.home');
    const get = name => document.getElementById('home-' + name);
    const topic = get('topic');
    const province = get('province');
    const query = get('query');
    const results = get('results');
    const number = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2, useGrouping: false });
    const fa = value => number.format(value);
    const valid = value => value != null && value !== '' && Number.isFinite(Number(value));
    const rowsFor = name => (mapScoresByTopic[name] || []).filter(row => valid(row.index_score))
        .sort((a,b) => b.index_score - a.index_score);
    const scores = name => mapScoresLookup[name]?.[topic.value];
    const names = [];
    const paths = new Map();
    const searchItems = [];
    let chart;
    let trendVersion = 0;

    function jump(id) {
        const target = document.getElementById(id);
        if (!target) return;
        target.scrollIntoView({ block: id === home.id ? 'start' : 'center' });
        if (target === query || target.hasAttribute('tabindex')) target.focus({ preventScroll:true });
    }

    function closeMenu() {
        get('menu').setAttribute('aria-expanded', 'false');
        get('nav').classList.remove('open');
    }
    get('menu').onclick = () => {
        const open = get('nav').classList.toggle('open');
        get('menu').setAttribute('aria-expanded', String(open));
    };
    document.addEventListener('click', event => {
        if (!get('menu').contains(event.target)) closeMenu();
        if (!get('search').contains(event.target)) results.hidden = true;
    });
    home.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            closeMenu();
            results.hidden = true;
        }
    });
    home.querySelectorAll('[data-scroll]').forEach(button => {
        button.onclick = () => jump(button.dataset.scroll);
    });

    // Use the same navigation, topic handlers and selection state as the full Atlas.
    home.querySelectorAll('[data-atlas]').forEach(button => {
        button.onclick = async () => {
            const name = button.dataset.atlas === 'detail' ? province.value : '';
            document.getElementById('btn-atlas').click();
            if (!await atlasDataReady) return;
            const index = topicsData.findIndex(item => item.topic_name === topic.value);
            document.querySelectorAll('#index-list .index-item')[index]?.click();
            if (!name) return;
            await ensureAtlasMap();
            if (location.hash === '#atlas') restoreSelectedProvince(name);
        };
    });

    function selectProvince(name) {
        province.value = name;
        render();
    }

    function suggest() {
        const key = normalizeFaSearch(query.value);
        results.replaceChildren();
        results.hidden = !key;
        if (!key) return;
        const matches = searchItems.filter(item => normalizeFaSearch(item.name).includes(key))
            .sort((a,b) => normalizeFaSearch(a.name).indexOf(key) - normalizeFaSearch(b.name).indexOf(key));
        if (!matches.length) results.textContent = 'نتیجه‌ای یافت نشد.';
        for (const item of matches.slice(0,10)) {
            const el = document.createElement(item.href ? 'a' : 'button');
            el.textContent = item.type + ' · ' + item.name;
            if (item.href) el.href = item.href;
            else {
                el.type = 'button';
                el.onclick = () => {
                    results.hidden = true;
                    query.value = item.name;
                    if (item.type === 'موضوع') topic.value = item.name;
                    else province.value = item.name;
                    render();
                    jump('home-overview');
                };
            }
            results.append(el);
        }
    }
    query.onfocus = query.oninput = suggest;
    get('search').onsubmit = event => {
        event.preventDefault();
        if (!query.value) query.focus();
        else results.firstElementChild?.click();
    };
    get('search').onkeydown = event => {
        if (!['ArrowDown','ArrowUp'].includes(event.key) || results.hidden) return;
        event.preventDefault();
        const next = event.key === 'ArrowDown'
            ? (event.target === query ? results.firstElementChild : event.target.nextElementSibling)
            : event.target.previousElementSibling;
        (next || query).focus();
    };
    let sessionVersion = 0;
    window.addEventListener('bina-session-ready', async event => {
        const version = ++sessionVersion;
        for (let i = searchItems.length - 1; i >= 0; --i) {
            if (searchItems[i].href) searchItems.splice(i, 1);
        }
        query.placeholder = 'جستجوی موضوع یا استان …';
        results.replaceChildren();
        results.hidden = true;
        if (!event.detail) return;
        try {
            const response = await dashboardFetch(API_BASE_URL + '/api/explorer/init', { credentials:'include' });
            if (!response.ok) return;
            const data = await response.json();
            if (version !== sessionVersion) return;
            for (const [subject, groups] of Object.entries(data.hierarchy || {})) {
                for (const name of new Set(Object.values(groups).flat())) {
                    const params = new URLSearchParams({ indicator:name, topic:subject, source:'search' });
                    searchItems.push({ name, type:'نماگر', href:SITE.page('explorer.html?' + params) });
                }
            }
            if (searchItems.some(item => item.href)) query.placeholder = 'جستجوی نماگر، موضوع یا استان …';
            if (document.activeElement === query) suggest();
        } catch (error) { console.warn('Indicator search unavailable', error); }
    });

    function svgElement(tag) {
        return document.createElementNS('http://www.w3.org/2000/svg',tag);
    }
    function buildMap(data) {
        const svg = svgElement('svg');
        svg.setAttribute('class','iran');
        svg.setAttribute('aria-label','نقشه امتیاز استان‌ها');
        // Equirectangular projection with the standard parallel near central Iran.
        for (const {geometry,properties} of data.features) {
            const name = properties.ProvincNam;
            const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
            const path = svgElement('path');
            const rings = polygons.flat().map(ring => 'M' + ring.map(([lon,lat]) =>
                ((lon-44)*17).toFixed(2) + ',' + ((40-lat)*20).toFixed(2)).join('L') + 'Z');
            path.setAttribute('d',rings.join(''));
            path.setAttribute('role','button');
            path.setAttribute('tabindex','0');
            path.append(svgElement('title'));
            path.onclick = () => selectProvince(name);
            path.onkeydown = event => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                selectProvince(name);
            };
            paths.set(name,path);
            svg.append(path);
        }
        svg.setAttribute('viewBox','-5 -3 343 312');
        get('map').replaceChildren(svg);
        paintMap(rowsFor(topic.value));
    }

    function paintMap(rows) {
        const max = Number(rows[0]?.index_score);
        const min = Number(rows.at(-1)?.index_score);
        get('high').textContent = rows.length ? fa(max) : '—';
        get('low').textContent = rows.length ? fa(min) : '—';
        if (!paths.size) return;
        for (const [name,path] of paths) {
            const score = scores(name)?.index_score;
            const t = max === min ? .5 : (score-min)/(max-min);
            const color = [239,233,204].map((v,i) => Math.round(v + ([87,91,35][i]-v)*t));
            path.setAttribute('fill',valid(score) ? 'rgb(' + color.join(',') + ')' : '#d6d3cc');
            const rank = scores(name)?.province_rank;
            const label = name + '، ' + (valid(score) ? 'امتیاز ' + fa(score) : 'بدون داده')
                + (valid(rank) ? '، رتبه ' + fa(rank) : '');
            path.firstElementChild.textContent = label;
            path.setAttribute('aria-label',label);
            path.setAttribute('aria-pressed',String(name === province.value));
            path.classList.toggle('selected',name === province.value);
        }
        const mini = get('map').firstElementChild.cloneNode(true);
        mini.setAttribute('aria-hidden','true');
        mini.querySelectorAll('path').forEach(el => el.removeAttribute('tabindex'));
        get('mini').replaceChildren(mini);
    }

    function ranking(rows) {
        const box = get('ranking');
        box.replaceChildren();
        get('years').textContent = rows.length ? topic.value + ' · ' + fa(rows[0].year) : '';
        const selected = rows.find(row => row.province_name === province.value);
        const list = rows.slice(0,4);
        if (selected && !list.includes(selected)) list[3] = selected;
        for (const row of list) {
            const btn = document.createElement('button');
            const value = document.createElement('span');
            btn.textContent = row.province_name;
            value.textContent = fa(row.index_score);
            btn.append(value);
            btn.style.setProperty('--score',Math.min(100,Math.max(0,Number(row.index_score))) + '%');
            btn.setAttribute('aria-pressed',String(row === selected));
            btn.onclick = () => selectProvince(row.province_name);
            box.append(btn);
        }
        if (!list.length) box.textContent = 'امتیازی ثبت نشده است.';
    }

    async function trend() {
        const request = ++trendVersion;
        const box = get('line');
        chart?.destroy();
        chart = null;
        box.textContent = 'در حال دریافت روند…';
        get('change').textContent = '';
        get('caption').textContent = topic.value + ' در استان ' + province.value;
        try {
            const series = await fetchAtlasTrend(province.value,topic.value);
            if (request !== trendVersion) return;
            const points = series.filter(item => valid(item.index_score) && valid(item.year));
            if (!points.length) {
                box.textContent = 'برای این انتخاب داده‌ای ثبت نشده است.';
                return;
            }
            const first = points[0], last = points.at(-1);
            get('change').textContent = points.length === 1
                ? 'امتیاز در سال ' + fa(last.year) + ' برابر با ' + fa(last.index_score) + ' بود.'
                : 'امتیاز از ' + fa(first.index_score) + ' در سال ' + fa(first.year) +
                  ' به ' + fa(last.index_score) + ' در سال ' + fa(last.year) + ' رسید.';
            const canvas = document.createElement('canvas');
            canvas.setAttribute('role','img');
            canvas.setAttribute('aria-label',points.map(row => fa(row.year) + '، ' + fa(row.index_score)).join(' / '));
            box.replaceChildren(canvas);
            chart = new Chart(canvas,{
                type:'line',
                data:{ datasets:[{ label:'امتیاز', data:points.map(row => ({ x:+row.year, y:+row.index_score })),
                    fill:true, backgroundColor:'#a6a46932', borderColor:'#686931', borderWidth:2,
                    pointRadius:3, pointBackgroundColor:'#686931' }] },
                options:{ responsive:true, maintainAspectRatio:false, animation:false,
                    plugins:{ legend:{ display:false }, tooltip:{ callbacks:{
                        title:items => fa(items[0].parsed.x), label:item => 'امتیاز ' + fa(item.parsed.y)
                    } } },
                    scales:{ x:{ type:'linear', ticks:{ precision:0, maxTicksLimit:4, callback:fa } },
                        y:{ ticks:{ maxTicksLimit:5, callback:fa } } }
                }
            });
        } catch (error) {
            if (request === trendVersion) box.textContent = 'نمایش نمودار روند ممکن نشد.';
        }
    }

    function render() {
        const rows = rowsFor(topic.value);
        const row = scores(province.value);
        get('summary').textContent = rows.length
            ? 'امتیاز ' + fa(rows.length) + ' استان در سال ' + fa(rows[0].year) + ' را روی نقشه مقایسه کنید.'
            : 'برای این موضوع امتیازی ثبت نشده است.';
        get('detail').textContent = valid(row?.index_score)
            ? 'امتیاز ' + fa(row.index_score) + (valid(row.province_rank) ? '  ·  رتبه ' + fa(row.province_rank) : '') + '  ·  سال ' + fa(row.year)
            : 'برای این استان امتیازی ثبت نشده است.';
        paintMap(rows);
        ranking(rows);
        trend();
    }

    function stories() {
        const featured = ['شاخص جامع فرهنگی اجتماعی','دانش و سرمایه انسانی','رفاه و عدالت اجتماعی'];
        for (const name of featured) {
            const best = rowsFor(name)[0];
            if (!best) continue;
            const button = document.createElement('button');
            button.className = 'paper';
            const title = document.createElement('strong');
            title.textContent = name;
            const image = document.createElement('img');
            image.alt = '';
            image.loading = 'lazy';
            image.src = SITE.asset('images/تاپیک ' + name + '.webp');
            const link = document.createElement('small');
            link.textContent = 'بررسی روی نقشه ←';
            button.append(title,'بالاترین امتیاز در ' + fa(best.year) + '، ' + best.province_name + ' با ' + fa(best.index_score),link,image);
            button.onclick = () => {
                topic.value = name;
                selectProvince(best.province_name);
                jump('home-overview');
            };
            get('stories').append(button);
        }
        get('features').hidden = !get('stories').childElementCount;
        home.querySelector('[data-scroll="home-features"]').hidden = get('features').hidden;
    }

    async function start() {
        const ready = await atlasDataReady;
        names.push(...Object.keys(mapScoresLookup).sort((a,b) => a.localeCompare(b,'fa')));
        if (!ready || !names.length || !topicsData.length) {
            get('summary').textContent = 'داده‌های اطلس در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.';
            get('detail').textContent = '';
            home.querySelector('[data-scroll="home-features"]').hidden = true;
            home.querySelector('.home-analysis').hidden = true;
            home.querySelectorAll('[data-scroll="home-bars"],[data-scroll="home-trend"]').forEach(el => el.hidden = true);
            return;
        }
        const topics = topicsData.map(item => item.topic_name);
        for (const [field,options,type,initial] of [
            [topic,topics,'موضوع','شاخص جامع فرهنگی اجتماعی'], [province,names,'استان','تهران']
        ]) {
            field.replaceChildren(...options.map(name => new Option(name,name)));
            field.value = options.includes(initial) ? initial : options[0];
            field.disabled = false;
            field.onchange = render;
            searchItems.push(...options.map(name => ({ name,type })));
        }
        if (document.activeElement === query) suggest();
        stories();
        render();
        try { buildMap(await loadProvinceGeometry()); }
        catch (error) { get('map').textContent = 'نقشه در دسترس نیست. از فهرست استان‌ها استفاده کنید.'; }
    }
    start();
})();
