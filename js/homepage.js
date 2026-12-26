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
    const comprehensive = 'شاخص جامع فرهنگی اجتماعی';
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
            if (location.hash !== '#atlas') history.pushState(null, '', '#atlas');
            window.setAtlasView(true);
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
        petalAtlas?.outline(paths);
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
            const color = [231,235,213].map((v,i) => Math.round(v + ([66,92,57][i]-v)*t));
            path.setAttribute('fill',valid(score) ? 'rgb(' + color.join(',') + ')' : '#d6d3cc');
            const rank = scores(name)?.province_rank;
            const label = name + '، ' + (valid(score) ? 'امتیاز ' + fa(score) : 'بدون داده')
                + (valid(rank) ? '، رتبه ' + fa(rank) : '');
            path.setAttribute('aria-label',label);
            path.setAttribute('aria-pressed',String(name === province.value));
            path.classList.toggle('selected',name === province.value);
        }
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

    // Thin labels on narrow charts without introducing unreported calendar years.
    function limitYearTicks(axis, maxLabels = Infinity) {
        const ticks = axis.ticks;
        const count = Math.min(maxLabels, Math.max(3, Math.floor(axis.chart.width / 55)));
        if (ticks.length > count) {
            axis.ticks = Array.from({length:count}, (_, i) =>
                ticks[Math.round(i * (ticks.length - 1) / (count - 1))]);
        }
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
                data:{ labels:points.map(row => fa(row.year)),
                    datasets:[{ label:'امتیاز', data:points.map(row => +row.index_score),
                    cubicInterpolationMode:'monotone',
                    fill:true, backgroundColor:'#72895E32', borderColor:'#425C39', borderWidth:2,
                    pointRadius:3, pointBackgroundColor:'#425C39' }] },
                options:{ responsive:true, maintainAspectRatio:false, animation:false,
                    plugins:{ legend:{ display:false }, tooltip:{ callbacks:{
                        title:items => items[0].label, label:item => 'امتیاز ' + fa(item.parsed.y)
                    } } },
                    scales:{ x:{
                        ticks:{ autoSkip:false, maxRotation:0 },
                        afterBuildTicks:axis => limitYearTicks(axis, 3)
                    },
                        y:{ ticks:{ maxTicksLimit:5, callback:fa } } }
                }
            });
        } catch (error) {
            if (request === trendVersion) box.textContent = 'نمایش نمودار روند ممکن نشد.';
        }
    }

    const matrix = get('matrix');
    const matrixProvince = get('matrix-province');
    const matrixStatus = get('matrix-status');
    const matrixMessage = get('matrix-message');
    const matrixRetry = get('matrix-retry');
    const matrixBody = get('matrix-body');
    const matrixKey = get('matrix-key');
    const matrixCanvas = get('matrix-chart');
    const theme = getComputedStyle(matrix);
    const olive = theme.getPropertyValue('--ui-primary').trim();
    const paper = theme.getPropertyValue('--ui-surface').trim();
    const ink = theme.getPropertyValue('--ui-text-strong').trim();
    let matrixChart;
    let matrixRequest;
    let overviewProvince;

    function matrixAxis(points, key, title) {
        const extent = Math.max(1, ...points.map(point => Math.abs(point[key])));
        const limit = Math.ceil(extent * 1.15);
        return {
            min:-limit, max:limit,
            ticks:{
                count:ctx => ctx.chart.width < 460 ? 5 : 9,
                callback:fa, maxRotation:0, color:ink, font:{size:12, weight:500}
            },
            grid:{
                drawTicks:false, color:ctx => ctx.tick.value === 0 ? olive : '#425C3926',
                lineWidth:ctx => ctx.tick.value === 0 ? 1.5 : 1
            },
            border:{display:false, dash:ctx => ctx.tick?.value === 0 ? [] : [3,4]},
            title:{display:true, text:title, color:ink, font:{size:14, weight:700}}
        };
    }

    // Keep the two gradients aligned to the plot rather than the canvas margins.
    const matrixStyle = {
        id:'matrixStyle',
        beforeDraw({ctx, chartArea:{left, right, top, bottom}}) {
            ctx.save();
            ctx.fillStyle = paper;
            ctx.fillRect(left, top, right - left, bottom - top);
            for (const gradient of [
                ctx.createLinearGradient(left, bottom, right, bottom),
                ctx.createLinearGradient(left, bottom, left, top)
            ]) {
                gradient.addColorStop(0, '#B76F4230');
                gradient.addColorStop(.5, '#B76F4200');
                gradient.addColorStop(.5, '#72895E00');
                gradient.addColorStop(1, '#72895E36');
                ctx.fillStyle = gradient;
                ctx.fillRect(left, top, right - left, bottom - top);
            }
            ctx.restore();
        },
        afterDatasetsDraw(chart) {
            const {ctx} = chart;
            ctx.save();
            ctx.font = '800 ' + (chart.width < 540 ? 13 : 15) + 'px ' + Chart.defaults.font.family;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const markers = chart.getDatasetMeta(0).data;
            markers.forEach((point, index) => {
                matrixKey.children[index].classList.toggle('active', point.active);
                // Chart.js draws active points last. Keep covered numbers off the top marker.
                if (!point.active && markers.some((other, i) =>
                    (i > index || other.active) &&
                    Math.hypot(point.x - other.x, point.y - other.y) < other.options.radius + 3
                )) return;
                ctx.fillStyle = point.active ? paper : ink;
                ctx.fillText(fa(index + 1), point.x, point.y + 1);
            });
            ctx.restore();
        }
    };

    function highlightMatrixPoint(index) {
        if (!matrixChart) return;
        const point = matrixChart.getDatasetMeta(0).data[index];
        const items = point ? [{datasetIndex:0, index}] : [];
        matrixChart.setActiveElements(items);
        matrixChart.tooltip.setActiveElements(items, point?.getCenterPoint());
        matrixChart.draw();
    }

    function indicatorButton(title, color, index) {
        const button = document.createElement('button');
        button.type = 'button';
        const marker = document.createElement('span');
        marker.style.borderColor = color;
        marker.textContent = fa(index + 1);
        button.append(marker, title);
        return button;
    }

    function drawMatrix(points, name) {
        const colors = points.map(p => p.color || olive);
        const scales = {
            x:matrixAxis(points, 'x', 'تغییرات نسبت به دوره قبل'),
            y:matrixAxis(points, 'y', 'فاصله از میانگین کل کشور')
        };
        const markers = {data:points, borderColor:colors, hoverBorderColor:colors};
        const previous = matrixChart?.data.datasets[0].data;
        const sameKey = previous?.length === points.length && points.every((point, i) =>
            point.topic === previous[i].topic && point.color === previous[i].color);
        if (!sameKey) matrixKey.replaceChildren(...points.map((point, index) => {
            const button = indicatorButton(point.topic, colors[index], index);
            // Let the chart process its pending pointer exit before highlighting the key.
            button.onmouseenter = button.onfocus = button.onclick = () => requestAnimationFrame(() => {
                if (button.matches(':hover,:focus')) highlightMatrixPoint(index);
            });
            button.onmouseleave = () => {
                if (!button.matches(':focus')) highlightMatrixPoint(-1);
            };
            button.onblur = () => highlightMatrixPoint(-1);
            return button;
        }));
        matrixCanvas.setAttribute('aria-label', 'ماتریس وضعیت استان ' + name + '، ' + points.map(p =>
            p.topic + '، تغییر امتیاز ' + fa(p.x) + '، فاصله از میانگین کشور ' + fa(p.y)
        ).join('؛ '));
        if (matrixChart) {
            matrixChart.setActiveElements([]);
            matrixChart.tooltip.setActiveElements([], {x:0, y:0});
            Object.assign(matrixChart.data.datasets[0], markers);
            matrixChart.options.scales = scales;
            matrixChart.update('none');
            return;
        }
        matrixChart = new Chart(matrixCanvas, {
            type:'scatter',
            plugins:[matrixStyle],
            data:{datasets:[{
                ...markers, backgroundColor:paper, hoverBackgroundColor:olive,
                borderWidth:3, hoverBorderWidth:3,
                pointRadius:ctx => ctx.chart.width < 540 ? 10 : 13,
                pointHoverRadius:ctx => ctx.chart.width < 540 ? 12 : 16,
                pointHitRadius:4
            }]},
            options:{
                responsive:true, maintainAspectRatio:false, animation:false,
                layout:{padding:4},
                scales,
                plugins:{
                    legend:{display:false},
                    tooltip:{
                        rtl:true, textDirection:'rtl', backgroundColor:ink, bodyColor:paper,
                        bodyFont:{size:15}, padding:10, caretPadding:14, cornerRadius:10, displayColors:false,
                        callbacks:{title:() => '', label:ctx => ctx.raw.topic}
                    }
                }
            }
        });
    }

    function clearMatrix() {
        matrixChart?.destroy();
        matrixChart = null;
        matrixBody.hidden = true;
    }

    async function updateMatrix() {
        const name = matrixProvince.value;
        if (matrix.hidden || !name) return;
        matrixRequest?.abort();
        const request = new AbortController();
        matrixRequest = request;
        matrixBody.inert = true;
        matrixBody.setAttribute('aria-busy', 'true');
        matrixRetry.hidden = true;
        matrixMessage.textContent = 'در حال دریافت داده‌های ماتریس استان ' + name + '…';
        matrixStatus.hidden = false;
        try {
            const response = await dashboardFetch(API_BASE_URL + '/api/atlas/status-matrix?province=' +
                encodeURIComponent(name), {credentials:'include', signal:request.signal});
            if (!response.ok) throw new Error('Matrix request failed');
            const data = await response.json();
            if (request.signal.aborted) return;
            const points = data.points.filter(point => point.topic !== comprehensive);
            if (!points.length) {
                clearMatrix();
                matrixMessage.textContent = 'برای مقایسه این استان داده کافی وجود ندارد.';
                return;
            }
            matrixBody.hidden = false;
            drawMatrix(points, name);
            matrixStatus.hidden = true;
        } catch (error) {
            if (request.signal.aborted) return;
            clearMatrix();
            matrixMessage.textContent = 'نمایش ماتریس وضعیت ممکن نشد.';
            matrixRetry.hidden = false;
        } finally {
            if (matrixRequest === request) {
                matrixRequest = null;
                matrixBody.inert = false;
                matrixBody.removeAttribute('aria-busy');
            }
        }
    }

    function enableAnalysis(id) {
        get(id + '-toggle').disabled = false;
        get(id + '-preview').disabled = false;
    }

    let closeActivePanel;
    function bindAnalysis(id, open, dispose, block = 'nearest') {
        const panel = get(id);
        const toggle = get(id + '-toggle');
        const preview = get(id + '-preview');
        const extra = get(id + '-extra');
        preview.onclick = () => {
            if (panel.hidden) toggle.click();
            else panel.scrollIntoView({block});
        };
        function close(restoreFocus = true) {
            dispose();
            if (extra) extra.open = false;
            panel.hidden = true;
            toggle.setAttribute('aria-expanded','false');
            closeActivePanel = null;
            if (restoreFocus) toggle.focus();
        }
        toggle.onclick = () => {
            if (!panel.hidden) return close();
            closeActivePanel?.(false);
            closeActivePanel = close;
            panel.hidden = false;
            toggle.setAttribute('aria-expanded','true');
            open();
            panel.scrollIntoView({block});
        };
        get(id + '-close').onclick = () => close();
        panel.onkeydown = event => {
            if (event.key === 'Escape' && event.target.tagName !== 'OPTION') close();
        };
    }

    bindAnalysis('matrix', updateMatrix, () => {
        matrixRequest?.abort();
        matrixRequest = null;
        clearMatrix();
    });
    matrixProvince.onchange = updateMatrix;
    matrixRetry.onclick = updateMatrix;
    matrixCanvas.onkeydown = event => {
        if (!matrixChart || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const points = matrixChart.getDatasetMeta(0).data;
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const active = matrixChart.getActiveElements()[0];
        const index = active ? (active.index + step + points.length) % points.length : 0;
        highlightMatrixPoint(index);
    };

    function setupProvincePicker(id, onChange, onOnly) {
        const picker = get(id + '-picker');
        const options = get(id + '-options');
        for (const name of names) {
            const label = document.createElement('label');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.value = name;
            label.append(input, name);
            if (onOnly) {
                const row = document.createElement('div');
                row.className = 'province-option';
                const only = document.createElement('button');
                only.type = 'button';
                only.textContent = 'فقط';
                only.setAttribute('aria-label', 'فقط ' + name);
                only.onclick = () => {
                    picker.open = false;
                    onOnly(name);
                    picker.querySelector('summary').focus({preventScroll:true});
                };
                row.append(label, only);
                options.append(row);
            } else options.append(label);
        }
        options.onchange = event => onChange(event.target.value, event.target.checked);
        picker.ontoggle = () => {
            if (picker.open) options.scrollIntoView({block:'nearest'});
        };
        picker.onkeydown = event => {
            if (event.key !== 'Escape' || !picker.open) return;
            event.stopPropagation();
            picker.open = false;
            picker.querySelector('summary').focus();
        };
        const dismiss = event => {
            if (picker.open && !picker.contains(event.target)) picker.open = false;
        };
        document.addEventListener('click', dismiss);
        document.addEventListener('focusin', dismiss);
        enableAnalysis(id);
    }

    function syncProvincePicker(id, selection) {
        for (const input of get(id + '-options').querySelectorAll('input')) {
            input.checked = selection.has(input.value);
        }
        get(id + '-count').textContent = fa(selection.size);
    }

    function setupIndicatorKey(id, indicators, render) {
        const key = get(id + '-key');
        indicators.forEach(({topic_name, master_color}, index) => {
            const button = indicatorButton(topic_name, master_color || olive, index);
            button.value = topic_name;
            button.setAttribute('aria-controls', get(id + '-chart').id);
            button.onclick = () => render(topic_name);
            key.append(button);
        });
    }

    function selectIndicator(id, name) {
        const key = get(id + '-key');
        if (!name) name = topic.value === comprehensive ? key.firstElementChild.value : topic.value;
        for (const button of key.children) {
            button.setAttribute('aria-pressed', String(button.value === name));
        }
        get(id + '-topic').textContent = name;
        return name;
    }

    const compareChart = get('compare-chart');
    let compareProvinces;
    let compareTopic;

    function setupComparison() {
        compareProvinces = new Set(names);
        setupProvincePicker('compare', (name, checked) => {
            if (checked) compareProvinces.add(name);
            else compareProvinces.delete(name);
            renderComparison();
        }, name => {
            compareProvinces = new Set([name]);
            selectProvince(name);
            renderComparison();
        });
        get('compare-all').onclick = () => {
            compareProvinces = new Set(names);
            renderComparison();
        };
        get('compare-clear').onclick = () => {
            compareProvinces.clear();
            renderComparison();
        };
    }

    function markComparedProvince() {
        for (const button of compareChart.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.value === province.value));
        }
    }

    function renderComparison(name = compareTopic) {
        compareTopic = selectIndicator('compare', name);
        syncProvincePicker('compare', compareProvinces);
        // The Atlas already holds each indicator's latest year and national ranks.
        const latest = rowsFor(compareTopic);
        const rows = latest.filter(row => compareProvinces.has(row.province_name));
        get('compare-year').textContent = latest.length
            ? 'رتبه کشوری و امتیاز از ۱۰۰ · سال ' + fa(latest[0].year) : '';
        const status = get('compare-status');
        const missing = compareProvinces.size - rows.length;
        status.hidden = !missing && rows.length > 0;
        if (!status.hidden) {
            status.textContent = missing
                ? 'برای ' + fa(missing) + ' استان داده‌ای ثبت نشده است.'
                : 'برای مقایسه، یک یا چند استان را انتخاب کنید.';
        }
        // Scores follow the province even when changing indicators reorders the rows.
        const previousScores = new Map(Array.from(compareChart.querySelectorAll('button'), button =>
            [button.value, button.querySelector('i').style.getPropertyValue('--score')]));
        compareChart.replaceChildren(...rows.map(row => {
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.value = row.province_name;
            button.onclick = () => selectProvince(row.province_name);
            const rank = document.createElement('small');
            rank.textContent = valid(row.province_rank) ? fa(row.province_rank) : '—';
            const bar = document.createElement('i');
            const score = Math.max(0, Math.min(100, row.index_score)) + '%';
            const previous = previousScores.get(row.province_name) || '0%';
            bar.style.setProperty('--score', score);
            if (previous !== score) {
                bar.style.setProperty('--previous-score', previous);
                bar.className = 'score-changing';
            }
            const value = document.createElement('b');
            value.textContent = fa(row.index_score);
            button.setAttribute('aria-label', row.province_name + '، رتبه کشوری ' + rank.textContent +
                '، امتیاز ' + value.textContent);
            button.append(rank, row.province_name, bar, value);
            item.append(button);
            return item;
        }));
        markComparedProvince();
    }

    bindAnalysis('compare', renderComparison, () => { get('compare-picker').open = false; }, 'start');

    const trendPicker = get('trends-picker');
    const trendCanvas = get('trends-chart');
    const trendStatus = get('trends-status');
    const trendProvinces = get('trends-provinces');
    let trendTopic;
    let trendChart;
    const selectedProvinces = new Map();
    const lineColors = [olive, '#28718a', '#b45633', '#77549c', '#16816c', '#ab4470', '#996710'];
    let historyScores;
    let historyRequest;

    function addProvince(name) {
        const used = new Set(selectedProvinces.values());
        const color = lineColors.find(value => !used.has(value)) ||
            'hsl(' + (names.indexOf(name) * 137 % 360) + ', 55%, 38%)';
        selectedProvinces.set(name, color);
    }

    function clearTrendChart() {
        trendChart?.destroy();
        trendChart = null;
        trendCanvas.parentElement.hidden = true;
    }

    function drawTrend(title, scores, years) {
        const datasets = Array.from(selectedProvinces, ([label, color]) => ({
            label, data:years.map(year => {
                const value = scores[label]?.[year];
                return valid(value) ? Number(value) : null;
            }),
            borderColor:color, backgroundColor:color, borderWidth:2,
            pointRadius:3, pointHoverRadius:5, spanGaps:true, cubicInterpolationMode:'monotone'
        }));
        trendCanvas.setAttribute('aria-label', title + '، ' + datasets.map(series =>
            series.label + '، ' + series.data.map((value,i) =>
                value == null ? '' : fa(years[i]) + '، ' + fa(value)
            ).filter(Boolean).join('؛ ')
        ).join(' / '));
        trendCanvas.parentElement.hidden = false;
        trendChart = new Chart(trendCanvas, {
            type:'line', data:{labels:years.map(fa), datasets},
            options:{
                responsive:true, maintainAspectRatio:false, animation:false,
                interaction:{mode:datasets.length > 6 ? 'nearest' : 'index', intersect:false},
                scales:{
                    x:{
                        ticks:{maxRotation:0, autoSkip:false, color:ink}, grid:{display:false},
                        afterBuildTicks:axis => limitYearTicks(axis)
                    },
                    y:{suggestedMin:0, suggestedMax:100, ticks:{callback:fa, stepSize:20, color:ink},
                        grid:{color:'#425C3926', drawTicks:false}}
                },
                plugins:{
                    legend:{display:false},
                    tooltip:{
                        rtl:true, textDirection:'rtl', backgroundColor:ink, bodyColor:paper,
                        titleAlign:'right', usePointStyle:true, cornerRadius:9,
                        callbacks:{label:item => item.dataset.label + '، ' + fa(item.parsed.y)}
                    }
                }
            }
        });
    }

    function renderTrends(name = trendTopic) {
        trendTopic = selectIndicator('trends', name);
        clearTrendChart();
        syncProvincePicker('trends', selectedProvinces);
        trendProvinces.replaceChildren();
        for (const [name,color] of selectedProvinces) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.textContent = name;
            chip.style.setProperty('--series',color);
            chip.setAttribute('aria-label','حذف ' + name);
            chip.onclick = () => {
                selectedProvinces.delete(name);
                renderTrends();
                trendPicker.querySelector('summary').focus({preventScroll:true});
            };
            trendProvinces.append(chip);
        }
        if (!historyScores) return;
        trendStatus.hidden = false;
        if (!selectedProvinces.size) {
            trendStatus.textContent = 'برای نمایش روند، یک یا چند استان را انتخاب کنید.';
            return;
        }
        const scores = historyScores[trendTopic] || {};
        const reported = new Set();
        for (const province of selectedProvinces.keys()) {
            for (const [year, value] of Object.entries(scores[province] || {})) {
                if (valid(year) && valid(value)) reported.add(Number(year));
            }
        }
        if (!reported.size) {
            trendStatus.textContent = 'داده‌ای برای نمایش روند این شاخص در استان‌های انتخاب‌شده وجود ندارد.';
            return;
        }
        trendStatus.hidden = true;
        drawTrend(trendTopic, scores, [...reported].sort((a,b) => a - b));
    }

    async function openTrends() {
        if (!selectedProvinces.size) addProvince(province.value);
        renderTrends();
        if (historyScores) return;
        trendStatus.hidden = false;
        trendStatus.textContent = 'در حال دریافت روند امتیازها…';
        const request = new AbortController();
        historyRequest = request;
        try {
            const response = await dashboardFetch(API_BASE_URL + '/api/atlas/topic-trends',
                {credentials:'include', signal:request.signal});
            if (!response.ok) throw new Error('Trend request failed');
            const {scores} = await response.json();
            if (request.signal.aborted) return;
            if (!scores || typeof scores !== 'object' || Array.isArray(scores)) throw new Error('Missing trend scores');
            historyScores = scores;
            renderTrends();
        } catch (error) {
            if (request.signal.aborted) return;
            trendStatus.textContent = 'نمایش روندها ممکن نشد. دوباره تلاش کنید.';
        } finally {
            if (historyRequest === request) historyRequest = null;
        }
    }

    bindAnalysis('trends', openTrends, () => {
        trendPicker.open = false;
        historyRequest?.abort();
        clearTrendChart();
    });

    let petalAtlas;
    bindAnalysis('geo', () => {
        if (!petalAtlas) {
            petalAtlas = createPetalAtlas(mapScoresByTopic, selectProvince, fa);
            get('geo-status').hidden = !!petalAtlas;
            get('geo-body').hidden = !petalAtlas;
            get('geo-province').disabled = !petalAtlas;
            petalAtlas?.outline(paths);
        }
        petalAtlas?.select(province.value);
    }, () => petalAtlas?.close());
    const trendExtra = get('trends-extra');
    trendExtra.ontoggle = () => {
        if (trendExtra.open) trend();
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
        if (!get('compare').hidden) markComparedProvince();
        if (trendExtra.open) trend();
        // The overview can seed the matrix, but the matrix has its own local selection.
        if (province.value !== overviewProvince) {
            overviewProvince = province.value;
            petalAtlas?.select(overviewProvince);
            matrixProvince.value = overviewProvince;
            updateMatrix();
        }
    }

    function reportCover(report) {
        const path = report.cover_url?.trim().replaceAll('\\', '/') || 'jostar' + report.book_id + '.webp';
        if (/^https?:\/\//i.test(path)) return path;
        const local = path.replace(/^(\.\/|\/)?(assets\/)?/, '');
        return SITE.asset(local.startsWith('images/') ? local : 'images/covers/' + local);
    }

    function reportCard(report) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.className = 'paper report-card';
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'dialog');
        const title = document.createElement('strong');
        title.textContent = report.title;
        const byline = document.createElement('span');
        byline.className = 'report-byline';
        const author = document.createElement('span');
        author.textContent = report.author;
        byline.append(author);
        if (report.date != null) byline.append(' · ' + fa(report.date));
        const action = document.createElement('small');
        action.textContent = 'مشاهده گزارش ←';
        const image = new Image();
        image.alt = '';
        image.loading = 'lazy';
        image.onerror = () => image.remove();
        image.src = reportCover(report);
        button.append(title, byline, action, image);
        button.onclick = () => {
            const dialog = get('report');
            const cover = dialog.querySelector('img');
            cover.hidden = !image.isConnected;
            cover.onerror = () => { cover.hidden = true; };
            if (!cover.hidden) cover.src = image.src;
            get('report-title').textContent = report.title;
            get('report-author').textContent = byline.textContent;
            get('report-summary').textContent = report.summary || '';
            dialog.showModal();
            dialog.scrollTop = 0;
        };
        item.append(button);
        return item;
    }

    function setupReportScroll(list, reports) {
        const prev = get('reports-prev');
        const next = get('reports-next');
        const count = reports.length;
        if (count < 2) {
            prev.hidden = next.hidden = true;
            return;
        }
        list.classList.toggle('report-pair', count === 2);
        // Buffer either end for native RTL swipes without tripling a large catalogue.
        const buffer = Math.min(count, 6);
        function copy(report) {
            const item = reportCard(report);
            item.setAttribute('aria-hidden','true');
            item.firstElementChild.tabIndex = -1;
            return item;
        }
        list.prepend(...reports.slice(-buffer).map(copy));
        list.append(...reports.slice(0, buffer).map(copy));
        let step = 0;
        function center() {
            if (!step) return;
            const index = Math.round(-list.scrollLeft / step);
            if (index < buffer || index >= buffer + count) {
                const target = index < buffer ? index + count : index - count;
                list.scrollTo({ left:-target * step, behavior:'instant' });
            }
        }
        function layout() {
            if (!list.clientWidth) return;
            const gap = parseFloat(getComputedStyle(list).columnGap);
            const width = list.firstElementChild.getBoundingClientRect().width + gap;
            if (step === width) return;
            if (!step) list.scrollTo({ left:-buffer * width, behavior:'instant' });
            step = width;
            center();
        }
        function move(delta) {
            center();
            const index = Math.round(-list.scrollLeft / step);
            list.scrollTo({ left:-(index + delta) * step });
        }
        prev.onclick = () => move(-1);
        next.onclick = () => move(1);
        if ('onscrollend' in list) {
            list.addEventListener('scrollend', center);
        } else {
            let timer;
            list.addEventListener('scroll', () => {
                clearTimeout(timer);
                timer = setTimeout(center, 200);
            }, { passive:true });
        }
        new ResizeObserver(layout).observe(list);
        layout();
    }

    async function loadReports() {
        const status = get('reports-status');
        try {
            const response = await dashboardFetch(API_BASE_URL + '/api/reports');
            if (!response.ok) throw new Error(response.status);
            const { reports } = await response.json();
            if (!reports.length) {
                status.textContent = 'هنوز گزارشی منتشر نشده است.';
            } else {
                const list = get('report-list');
                list.replaceChildren(...reports.map(reportCard));
                get('reports-row').hidden = false;
                setupReportScroll(list, reports);
                status.hidden = true;
            }
        } catch (error) {
            status.textContent = 'دریافت گزارش‌ها ممکن نشد. لطفاً کمی بعد دوباره تلاش کنید.';
            console.warn('Reports unavailable', error);
        }
        if (['#reports', '#findings'].includes(location.hash)) jump('home-reports');
    }

    async function start() {
        const ready = await atlasDataReady;
        names.push(...Object.keys(mapScoresLookup).sort((a,b) => a.localeCompare(b,'fa')));
        if (!ready || !names.length || !topicsData.length) {
            get('summary').textContent = 'داده‌های اطلس در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.';
            get('detail').textContent = '';
            matrixMessage.textContent = 'داده‌های اطلس در دسترس نیست.';
            home.querySelector('.home-paths').hidden = true;
            return;
        }
        const topics = topicsData.map(item => item.topic_name);
        for (const [field,options,type,initial] of [
            [topic,topics,'موضوع',comprehensive], [province,names,'استان','تهران']
        ]) {
            field.replaceChildren(...options.map(name => new Option(name,name)));
            field.value = options.includes(initial) ? initial : options[0];
            field.disabled = false;
            field.onchange = render;
            searchItems.push(...options.map(name => ({ name,type })));
        }
        matrixProvince.replaceChildren(...names.map(name => new Option(name,name)));
        matrixProvince.disabled = false;
        enableAnalysis('matrix');
        enableAnalysis('geo');
        const indicators = topicsData.filter(item => item.topic_name !== comprehensive)
            .sort((a,b) => a.topic_name.localeCompare(b.topic_name, 'fa'));
        if (indicators.length) {
            setupIndicatorKey('compare', indicators, renderComparison);
            setupIndicatorKey('trends', indicators, renderTrends);
            setupComparison();
            setupProvincePicker('trends', (name, checked) => {
                if (checked) addProvince(name);
                else selectedProvinces.delete(name);
                renderTrends();
            });
        }
        refreshSearch();
        render();
        try { buildMap(await loadProvinceGeometry()); }
        catch (error) { get('map').textContent = 'نقشه در دسترس نیست. از فهرست استان‌ها استفاده کنید.'; }
    }
    loadReports();
    start();
})();
