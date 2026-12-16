// Public Atlas summaries and session-scoped Explorer suggestions.
(() => {
    'use strict';
    const home = document.querySelector('.home');
    const get = name => document.getElementById('home-' + name);
    const topic = get('topic');
    const province = get('province');
    const query = get('query');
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

    home.querySelectorAll('[data-scroll]').forEach(button => {
        button.onclick = () => jump(button.dataset.scroll);
    });

    // Use the same navigation, topic handlers and selection state as the full Atlas.
    home.querySelectorAll('[data-atlas]').forEach(button => {
        button.onclick = async () => {
            const name = button.dataset.atlas === 'detail' ? province.value : '';
            document.getElementById('btn-atlas').click();
            if (!await atlasDataReady || location.hash !== '#atlas') return;
            clearSelection();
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

    function refreshSearch() {
        landingSearch.update(searchItems, item => {
            if (item.type === 'موضوع') topic.value = item.name;
            else province.value = item.name;
            render();
            jump('home-overview');
        });
    }

    let sessionVersion = 0;
    window.addEventListener('bina-session-ready', async event => {
        const version = ++sessionVersion;
        for (let i = searchItems.length - 1; i >= 0; --i) {
            if (searchItems[i].href) searchItems.splice(i, 1);
        }
        query.placeholder = 'جستجوی موضوع یا استان …';
        refreshSearch();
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
            refreshSearch();
        } catch (error) { console.warn('Indicator search unavailable', error); }
    });

    function svgElement(tag) {
        return document.createElementNS('http://www.w3.org/2000/svg',tag);
    }
    function buildMap(data) {
        const svg = svgElement('svg');
        const hint = document.createElement('span');
        hint.className = 'province-hint';
        hint.hidden = true;
        hint.setAttribute('aria-hidden','true');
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
            const hover = () => {
                hint.textContent = path.getAttribute('aria-label');
                hint.hidden = false;
            };
            path.onpointerenter = path.onfocus = hover;
            path.onpointerleave = path.onblur = () => { hint.hidden = true; };
            path.onclick = () => {
                selectProvince(name);
                hover();
            };
            path.onkeydown = event => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                selectProvince(name);
            };
            paths.set(name,path);
            svg.append(path);
        }
        svg.setAttribute('viewBox','-5 -3 343 312');
        get('map').replaceChildren(svg, hint);
        paintMap(rowsFor(topic.value));
    }

    function paintMap(rows) {
        const max = Number(rows[0]?.index_score);
        const min = Number(rows.at(-1)?.index_score);
        get('high').textContent = rows.length ? 'بیشترین ' + fa(max) : '—';
        get('low').textContent = rows.length ? 'کمترین ' + fa(min) : '—';
        if (!paths.size) return;
        get('map').querySelector('.province-hint').hidden = true;
        for (const [name,path] of paths) {
            const score = scores(name)?.index_score;
            const t = max === min ? .5 : (score-min)/(max-min);
            const color = [239,233,204].map((v,i) => Math.round(v + ([87,91,35][i]-v)*t));
            path.setAttribute('fill',valid(score) ? 'rgb(' + color.join(',') + ')' : '#d6d3cc');
            const rank = scores(name)?.province_rank;
            const label = name + '، ' + (valid(score) ? 'امتیاز ' + fa(score) : 'بدون داده')
                + (valid(rank) ? '، رتبه ' + fa(rank) : '');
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
        const list = rows.slice(0,3);
        const compare = selected && !list.includes(selected);
        if (compare) list.push(selected);
        get('ranking-note').textContent = rows.length > 3
            ? (compare ? 'سه امتیاز بالاتر در کنار استان منتخب' : 'سه امتیاز بالاتر در کشور') : '';
        for (const row of list) {
            const btn = document.createElement('button');
            const value = document.createElement('span');
            btn.textContent = row.province_name;
            value.textContent = fa(row.index_score);
            btn.append(value);
            btn.style.setProperty('--score',Math.min(100,Math.max(0,Number(row.index_score))) + '%');
            btn.setAttribute('aria-pressed',String(row === selected));
            btn.onclick = () => {
                selectProvince(row.province_name);
                box.querySelector('[aria-pressed=true]')?.focus({ preventScroll:true });
            };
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
            const points = series.filter(item => valid(item.index_score) && valid(item.year))
                .sort((a,b) => a.year - b.year);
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
                    scales:{ x:{
                        type:'linear', bounds:'data', ticks:{ callback:fa, maxRotation:0 },
                        afterBuildTicks(axis) {
                            // Keep the first and last actual year legible even in a narrow card.
                            const start = Number(first.year), end = Number(last.year);
                            const middle = Math.round((start + end) / 2);
                            axis.ticks = [...new Set([start,middle,end])].map(value => ({ value }));
                        }
                    },
                        y:{ ticks:{ maxTicksLimit:5, callback:fa } } }
                }
            });
        } catch (error) {
            if (request === trendVersion) box.textContent = 'نمایش نمودار روند ممکن نشد.';
        }
    }

    const matrix = get('matrix');
    const matrixToggle = get('matrix-toggle');
    const matrixProvince = get('matrix-province');
    const matrixStatus = get('matrix-status');
    const matrixCanvas = get('matrix-chart');
    let matrixChart;
    let matrixRequest;
    let matrixName;

    function matrixAxis(points, key, title) {
        const extent = Math.max(1, ...points.map(point => Math.abs(point[key])));
        const limit = Math.ceil(extent * 1.15);
        return {
            min:-limit, max:limit,
            ticks:{
                count:ctx => key === 'x' && ctx.chart.width < 460 ? 5 : 9,
                callback:fa, maxRotation:0, color:'#655f46'
            },
            grid:{
                color:ctx => ctx.tick.value === 0 ? '#494529a6' : '#655f4617',
                lineWidth:ctx => ctx.tick.value === 0 ? 2 : 1
            },
            border:{display:false},
            title:{display:true, text:title, color:'#494529', font:{size:14, weight:'bold'}}
        };
    }

    // Keep the two gradients aligned to the plot rather than the canvas margins.
    const matrixBackground = {
        id:'matrixBackground',
        beforeDraw({ctx, chartArea:{left, right, top, bottom}}) {
            ctx.save();
            for (const gradient of [
                ctx.createLinearGradient(left, bottom, right, bottom),
                ctx.createLinearGradient(left, bottom, left, top)
            ]) {
                gradient.addColorStop(0, '#c9664926');
                gradient.addColorStop(.5, '#fffdf700');
                gradient.addColorStop(1, '#75954430');
                ctx.fillStyle = gradient;
                ctx.fillRect(left, top, right - left, bottom - top);
            }
            ctx.restore();
        }
    };

    function drawMatrix(points, name) {
        matrixCanvas.setAttribute('aria-label', 'ماتریس وضعیت استان ' + name + '، ' + points.map(p =>
            p.topic + '، تغییر امتیاز ' + fa(p.x) + '، فاصله از میانگین کشور ' + fa(p.y)
        ).join('؛ '));
        matrixChart = new Chart(matrixCanvas, {
            type:'scatter',
            plugins:[matrixBackground],
            data:{datasets:[{
                data:points, backgroundColor:points.map(p => p.color || '#585a25'),
                borderColor:'#fff', borderWidth:1.5,
                pointRadius:ctx => ctx.chart.width < 540 ? 10 : 15,
                pointHoverRadius:ctx => ctx.chart.width < 540 ? 13 : 18,
                pointHitRadius:4
            }]},
            options:{
                responsive:true, maintainAspectRatio:false, animation:false,
                layout:{padding:8},
                scales:{
                    x:matrixAxis(points, 'x', 'تغییرات نسبت به دوره قبل'),
                    y:matrixAxis(points, 'y', 'فاصله از میانگین کل کشور')
                },
                plugins:{
                    legend:{display:false},
                    tooltip:{
                        rtl:true, textDirection:'rtl', backgroundColor:'#393619',
                        bodyFont:{size:15}, padding:10,
                        callbacks:{title:() => '', label:ctx => ctx.raw.topic}
                    }
                }
            }
        });
    }

    async function updateMatrix() {
        if (matrix.hidden) return;
        const name = province.value;
        if (matrixName === name && (matrixChart || matrixRequest)) return;
        matrixName = name;
        matrixProvince.value = name;
        matrixRequest?.abort();
        matrixChart?.destroy();
        matrixChart = null;
        matrixCanvas.parentElement.hidden = true;
        matrixStatus.hidden = false;
        matrixStatus.textContent = 'در حال دریافت داده‌های ماتریس…';
        if (!name) return;
        const request = new AbortController();
        matrixRequest = request;
        try {
            const response = await dashboardFetch(API_BASE_URL + '/api/atlas/status-matrix?province=' +
                encodeURIComponent(name), {credentials:'include', signal:request.signal});
            if (!response.ok) throw new Error('Matrix request failed');
            const {points} = await response.json();
            if (request.signal.aborted) return;
            if (!points.length) {
                matrixStatus.textContent = 'برای مقایسه این استان داده کافی وجود ندارد.';
                return;
            }
            matrixStatus.hidden = true;
            matrixCanvas.parentElement.hidden = false;
            drawMatrix(points, name);
        } catch (error) {
            if (request.signal.aborted) return;
            matrixCanvas.parentElement.hidden = true;
            matrixStatus.hidden = false;
            matrixStatus.textContent = 'نمایش ماتریس وضعیت ممکن نشد. دوباره تلاش کنید.';
        } finally {
            if (matrixRequest === request) matrixRequest = null;
        }
    }

    function closeMatrix() {
        matrixRequest?.abort();
        matrixRequest = null;
        matrixChart?.destroy();
        matrixChart = null;
        matrix.hidden = true;
        matrixToggle.setAttribute('aria-expanded','false');
        matrixToggle.focus();
    }
    matrixToggle.onclick = () => {
        if (!matrix.hidden) return closeMatrix();
        matrixToggle.setAttribute('aria-expanded','true');
        matrix.hidden = false;
        updateMatrix();
        matrix.scrollIntoView({block:'nearest'});
    };
    get('matrix-close').onclick = closeMatrix;
    matrixProvince.onchange = () => selectProvince(matrixProvince.value);
    matrix.onkeydown = event => {
        if (event.key === 'Escape') closeMatrix();
    };
    matrixCanvas.onkeydown = event => {
        if (!matrixChart || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const points = matrixChart.getDatasetMeta(0).data;
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const active = matrixChart.getActiveElements()[0];
        const index = active ? (active.index + step + points.length) % points.length : 0;
        const items = [{datasetIndex:0, index}];
        matrixChart.setActiveElements(items);
        matrixChart.tooltip.setActiveElements(items, points[index].getCenterPoint());
        matrixChart.update('none');
    };

    function render() {
        const rows = rowsFor(topic.value);
        const row = scores(province.value);
        get('summary').textContent = rows.length
            ? 'مقایسه امتیاز ' + fa(rows.length) + ' استان در سال ' + fa(rows[0].year)
            : 'برای این موضوع امتیازی ثبت نشده است.';
        const detail = get('detail');
        detail.replaceChildren();
        if (valid(row?.index_score)) {
            for (const [label, value] of [['امتیاز',row.index_score], ['رتبه',row.province_rank], ['سال',row.year]]) {
                if (!valid(value)) continue;
                const stat = document.createElement('span');
                const amount = document.createElement('strong');
                amount.textContent = fa(value);
                stat.append(label, amount);
                detail.append(stat);
            }
        } else detail.textContent = 'برای این استان امتیازی ثبت نشده است.';
        paintMap(rows);
        ranking(rows);
        trend();
        updateMatrix();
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
        document.querySelector('[data-nav="findings"]').hidden = get('features').hidden;
        if (location.hash === '#findings') jump('home-features');
    }

    async function start() {
        const ready = await atlasDataReady;
        names.push(...Object.keys(mapScoresLookup).sort((a,b) => a.localeCompare(b,'fa')));
        if (!ready || !names.length || !topicsData.length) {
            get('summary').textContent = 'داده‌های اطلس در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.';
            get('detail').textContent = '';
            matrixToggle.disabled = true;
            matrixStatus.textContent = 'داده‌های اطلس در دسترس نیست.';
            document.querySelector('[data-nav="findings"]').hidden = true;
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
        matrixProvince.replaceChildren(...names.map(name => new Option(name,name)));
        matrixProvince.disabled = false;
        refreshSearch();
        stories();
        render();
        try { buildMap(await loadProvinceGeometry()); }
        catch (error) { get('map').textContent = 'نقشه در دسترس نیست. از فهرست استان‌ها استفاده کنید.'; }
    }
    start();
})();
