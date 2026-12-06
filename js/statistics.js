// Statistical yearbooks: exact-value tables, independent geographic levels and shareable filters.
function formatStatValue(value) {
    if (value === null || value === undefined) return '—';
    const [integer, fraction] = String(value).split('.');
    return toFa(integer.replace(/\B(?=(\d{3})+(?!\d))/g, '٬') + (fraction ? '٫' + fraction : ''));
}

(function () {
    const $ = id => document.getElementById(id);
    const levelLabels = {national: 'کشور', province: 'استان', county: 'شهرستان'};
    const dimensionLabels = {province: 'استان', county: 'شهرستان', shahrestan: 'شهرستان', country: 'کشور', sex: 'جنسیت', residence: 'محل سکونت', age: 'سن'};
    const state = {catalog: [], selected: null, metadata: null, level: 'national', filters: {}, from: '', to: '', offset: 0, view: 'table', data: null};
    let selectionRequest = 0, dataRequest = 0, selectionController, dataController, chart, retry;

    function message(title, text) {
        $('stat-empty-title').textContent = title;
        $('stat-empty-text').textContent = text;
        $('stat-empty').hidden = false;
    }
    function clearResults() {
        state.data = null;
        if (chart) { chart.destroy(); chart = null; }
        for (const id of ['stat-table-wrap', 'stat-chart-wrap', 'stat-pagination', 'stat-chart-note']) $(id).hidden = true;
        $('stat-export').disabled = true;
    }
    function error(err, action) {
        if (err.name === 'AbortError') return;
        $('stat-error-text').textContent = err.message || 'دریافت اطلاعات انجام نشد.';
        $('stat-error').hidden = false;
        document.querySelector('.stat-results').setAttribute('aria-busy', 'false');
        retry = action;
        $('stat-summary').textContent = 'دریافت داده‌ها انجام نشد.';
        message('دریافت اطلاعات انجام نشد', 'اتصال را بررسی کنید و دوباره تلاش کنید.');
    }
    async function request(endpoint, params, signal, blob = false) {
        const response = await dashboardFetch(`${window.API_BASE_URL}/api/statistics/${endpoint}?${params}`, {credentials: 'include', signal});
        if (response.status === 401 || response.status === 403) {
            setAuthNext({page: 'statistics', search: location.search});
            location.replace(authLoginUrl());
            throw new Error('برای مشاهده داده‌ها وارد حساب خود شوید.');
        }
        if (!response.ok) {
            let detail;
            try { detail = (await response.json()).detail; } catch (_) { /* Use the readable fallback. */ }
            throw new Error(typeof detail === 'string' ? detail : detail?.message || 'دریافت اطلاعات انجام نشد؛ دوباره تلاش کنید.');
        }
        return blob ? response.blob() : response.json();
    }
    function selectionParams() { return new URLSearchParams(state.selected); }
    function dataParams() {
        const params = selectionParams();
        params.set('level', state.level);
        if (state.from) params.set('year_from', state.from);
        if (state.to) params.set('year_to', state.to);
        params.set('filters', JSON.stringify(state.filters));
        return params;
    }
    function updateUrl() {
        if (!state.selected) return;
        const params = dataParams();
        params.set('view', state.view);
        history.replaceState(null, '', `${location.pathname}?${params}`);
        $('stat-share').disabled = false;
    }
    function option(value, label) { const el = document.createElement('option'); el.value = value; el.textContent = label; return el; }
    function renderCatalog() {
        const query = $('stat-search').value.trim().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, '');
        const groups = new Map();
        let count = 0;
        for (const item of state.catalog) {
            if (query && ![item.book, item.table, item.stat_name].join(' ').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, '').includes(query)) continue;
            if (!groups.has(item.book)) groups.set(item.book, new Map());
            const tables = groups.get(item.book);
            if (!tables.has(item.table)) tables.set(item.table, []);
            tables.get(item.table).push(item);
            count++;
        }
        $('stat-catalog-count').textContent = `${toFa(count)} آمار در ${toFa(groups.size)} کتاب`;
        $('stat-catalog').replaceChildren();
        for (const [book, tables] of groups) {
            const section = document.createElement('details');
            const heading = document.createElement('summary'); heading.textContent = book;
            section.append(heading); section.open = !!query || state.selected?.book === book;
            for (const [table, items] of tables) {
                const nested = document.createElement('details');
                const title = document.createElement('summary'); title.textContent = table; nested.append(title);
                nested.open = !!query || (state.selected?.book === book && state.selected?.table === table);
                for (const item of items) {
                    const button = document.createElement('button'); button.type = 'button'; button.textContent = item.stat_name;
                    const current = state.selected && ['book', 'table', 'stat_name'].every(key => item[key] === state.selected[key]);
                    button.setAttribute('aria-current', String(!!current));
                    button.addEventListener('click', () => selectStat(item)); nested.append(button);
                }
                section.append(nested);
            }
            $('stat-catalog').append(section);
        }
        if (!count) $('stat-catalog').textContent = query ? 'نتیجه‌ای یافت نشد.' : 'هنوز کتابی ثبت نشده است.';
    }
    function renderFilters() {
        $('stat-filters').replaceChildren();
        for (const filter of state.metadata.filters[state.level] || []) {
            const label = document.createElement('label'); label.textContent = dimensionLabels[filter.name] || filter.name;
            const select = document.createElement('select'); select.dataset.dimension = filter.name;
            select.append(option('', 'همه موارد'));
            for (const item of filter.values) select.append(option(item.value, item.label));
            select.value = state.filters[filter.name] || '';
            select.addEventListener('change', () => {
                if (select.value) state.filters[filter.name] = select.value; else delete state.filters[filter.name];
                state.offset = 0; loadData();
            });
            label.append(select); $('stat-filters').append(label);
        }
        if (!$('stat-filters').children.length) $('stat-filters').textContent = 'تفکیک دیگری برای این سطح ثبت نشده است.';
    }
    function renderControls() {
        const years = state.metadata.years;
        for (const id of ['stat-year-from', 'stat-year-to']) {
            $(id).replaceChildren(...years.map(year => option(year, toFa(year))));
        }
        $('stat-year-from').value = state.from;
        $('stat-year-to').value = state.to;
        for (const button of $('stat-levels').querySelectorAll('button')) {
            button.disabled = !state.metadata.levels.includes(button.dataset.level);
            button.setAttribute('aria-pressed', String(button.dataset.level === state.level));
            button.title = button.disabled ? 'در این سطح داده‌ای ثبت نشده است.' : '';
        }
        $('stat-controls').hidden = !years.length;
        renderFilters();
    }
    async function selectStat(item, initial = null) {
        const token = ++selectionRequest;
        ++dataRequest;
        selectionController?.abort(); dataController?.abort();
        selectionController = new AbortController();
        state.selected = {book: item.book, table: item.table, stat_name: item.stat_name};
        state.metadata = null; state.filters = {}; state.offset = 0;
        $('stat-error').hidden = true; $('stat-controls').hidden = true;
        document.querySelector('.stat-results').setAttribute('aria-busy', 'true');
        clearResults(); renderCatalog(); updateUrl();
        $('stat-title').textContent = item.stat_name;
        $('stat-breadcrumb').textContent = `آمارنامه‌ها / ${item.book}`;
        $('stat-subtitle').textContent = item.table;
        $('stat-summary').textContent = 'در حال دریافت اطلاعات آمار…';
        message('در حال آماده‌سازی داده‌ها', 'سال‌ها و تفکیک‌های موجود در حال دریافت هستند.');
        try {
            const metadata = await request('selection', selectionParams(), selectionController.signal);
            if (token !== selectionRequest) return;
            state.metadata = metadata;
            state.level = metadata.levels.includes(initial?.get('level')) ? initial.get('level') : metadata.levels[0] || 'national';
            state.from = String(metadata.years[0] || ''); state.to = String(metadata.years.at(-1) || '');
            if (initial) {
                for (const [param, key] of [['year_from', 'from'], ['year_to', 'to']]) {
                    if (metadata.years.map(String).includes(initial.get(param))) state[key] = initial.get(param);
                }
                if (Number(state.from) > Number(state.to)) [state.from, state.to] = [state.to, state.from];
                state.view = ['table', 'trend', 'compare'].includes(initial.get('view')) ? initial.get('view') : 'table';
                try {
                    const filters = JSON.parse(initial.get('filters') || '{}');
                    for (const filter of metadata.filters[state.level] || []) {
                        if (filter.values.some(value => value.value === filters?.[filter.name])) state.filters[filter.name] = filters[filter.name];
                    }
                } catch (_) { /* Ignore malformed bookmark filters. */ }
            }
            renderControls(); await loadData();
        } catch (err) { if (token === selectionRequest) error(err, () => selectStat(item, initial)); }
    }
    async function loadData() {
        const token = ++dataRequest;
        dataController?.abort(); dataController = new AbortController();
        clearResults(); updateUrl(); $('stat-error').hidden = true;
        $('stat-summary').textContent = 'در حال دریافت داده‌ها…';
        document.querySelector('.stat-results').setAttribute('aria-busy', 'true');
        message('در حال دریافت داده‌ها', 'انتخاب شما در حال بارگذاری است.');
        const params = dataParams(); params.set('offset', state.offset); params.set('limit', 50);
        try {
            const data = await request('data', params, dataController.signal);
            if (token !== dataRequest) return;
            state.data = data;
            $('stat-summary').textContent = `${toFa(data.total_series)} ردیف · ${toFa(data.total_observations)} مشاهده · سطح ${levelLabels[state.level]}`;
            $('stat-export').disabled = !data.total_observations;
            renderResults();
        } catch (err) { if (token === dataRequest) error(err, loadData); }
        finally { if (token === dataRequest) document.querySelector('.stat-results').setAttribute('aria-busy', 'false'); }
    }
    function renderResults() {
        const data = state.data;
        if (!data) return;
        for (const button of $('stat-views').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
        $('stat-empty').hidden = !!data.series.length;
        $('stat-table-wrap').hidden = !data.series.length || state.view !== 'table';
        $('stat-chart-wrap').hidden = !data.series.length || state.view === 'table';
        $('stat-chart-note').hidden = state.view === 'table' || !data.series.length;
        $('stat-pagination').hidden = !data.series.length;
        if (!data.series.length) {
            message('داده‌ای برای این انتخاب موجود نیست', 'سطح جغرافیایی، بازه سال یا تفکیک‌ها را تغییر دهید. داده‌ها پس از ثبت در آمارنامه اینجا نمایش داده می‌شوند.');
            return;
        }
        $('stat-page-label').textContent = `ردیف ${toFa(state.offset + 1)} تا ${toFa(state.offset + data.series.length)} از ${toFa(data.total_series)}`;
        $('stat-prev').disabled = state.offset === 0;
        $('stat-next').disabled = state.offset + data.series.length >= data.total_series;
        if (chart) { chart.destroy(); chart = null; }
        if (state.view === 'table') {
            const thead = $('stat-data-table').querySelector('thead'); const tbody = $('stat-data-table').querySelector('tbody');
            thead.replaceChildren(); tbody.replaceChildren();
            const row = document.createElement('tr');
            for (const label of ['جغرافیا / تفکیک', ...data.years.map(toFa)]) {
                const th = document.createElement('th'); th.scope = 'col'; th.textContent = label; row.append(th);
            }
            thead.append(row);
            for (const series of data.series) {
                const tr = document.createElement('tr'); const heading = document.createElement('th');
                heading.scope = 'row'; heading.textContent = series.label; tr.append(heading);
                for (const year of data.years) { const td = document.createElement('td'); td.textContent = formatStatValue(series.values[year]); tr.append(td); }
                tbody.append(tr);
            }
            $('stat-caption').textContent = `${state.selected.stat_name} — ${levelLabels[state.level]}`;
            return;
        }
        if (typeof Chart === 'undefined') {
            $('stat-chart-wrap').hidden = true;
            message('نمودار در دسترس نیست', 'برای مشاهده داده‌ها، نمایش جدول را انتخاب کنید.'); return;
        }
        const series = data.series.slice(0, 12);
        const colors = ['#596315', '#ab965d', '#527b80', '#b77654', '#837698', '#8eaa64', '#5273a1', '#bba158', '#588b6b', '#a16e86', '#807d57', '#7ca0a8'];
        const numeric = value => value == null || !Number.isFinite(Number(value)) ? null : Number(value);
        const latest = data.years.at(-1);
        const datasets = state.view === 'compare' ? [{label: toFa(latest), data: series.map(item => numeric(item.values[latest])), backgroundColor: colors, borderRadius: 4}] :
            series.map((item, index) => ({label: item.label, data: data.years.map(year => numeric(item.values[year])), borderColor: colors[index], backgroundColor: colors[index], tension: .2, spanGaps: false, pointRadius: 3}));
        chart = new Chart($('stat-chart'), {type: state.view === 'compare' ? 'bar' : 'line', data: {
            labels: state.view === 'compare' ? series.map(item => item.label) : data.years.map(toFa), datasets}, options: {
            responsive: true, maintainAspectRatio: false, locale: 'fa-IR', animation: false,
            plugins: {legend: {display: state.view !== 'compare', position: 'bottom', rtl: true, labels: {font: {family: 'PeydaFaNumWeb'}, boxWidth: 10}}},
            scales: {x: {ticks: {font: {family: 'PeydaFaNumWeb'}, maxRotation: 45}}, y: {ticks: {font: {family: 'PeydaFaNumWeb'}}}}}});
        $('stat-chart-note').textContent = `نمودار، ${toFa(series.length)} ردیف نخست این صفحه را نشان می‌دهد${state.view === 'compare' ? `؛ سال ${toFa(latest)}` : ''}. مقادیر دقیق در جدول و فایل خروجی قرار دارند.`;
    }
    async function init() {
        const initial = new URLSearchParams(location.search);
        $('stat-error').hidden = true;
        try {
            const catalog = await request('catalog', new URLSearchParams());
            state.catalog = catalog.items; renderCatalog();
            if (!state.catalog.length) {
                $('stat-summary').textContent = 'هنوز داده‌ای منتشر نشده است.';
                message('آمارنامه‌ها به‌زودی در دسترس خواهند بود', 'پس از ثبت کتاب‌ها و داده‌های آماری، می‌توانید آن‌ها را در سطح کشور، استان و شهرستان بررسی کنید.');
                return;
            }
            const selected = state.catalog.find(item => ['book', 'table', 'stat_name'].every(key => item[key] === initial.get(key))) || state.catalog[0];
            await selectStat(selected, initial);
        } catch (err) { error(err, init); }
    }
    $('stat-search').addEventListener('input', renderCatalog);
    $('stat-retry').addEventListener('click', () => retry?.());
    $('stat-levels').addEventListener('click', event => {
        const button = event.target.closest('button[data-level]');
        if (!button || button.disabled || !state.metadata || state.level === button.dataset.level) return;
        state.level = button.dataset.level; state.filters = {}; state.offset = 0; renderControls(); loadData();
    });
    for (const id of ['stat-year-from', 'stat-year-to']) $(id).addEventListener('change', () => {
        state.from = $('stat-year-from').value; state.to = $('stat-year-to').value;
        if (+state.from > +state.to) {
            if (id === 'stat-year-from') state.to = state.from; else state.from = state.to;
        }
        state.offset = 0; renderControls(); loadData();
    });
    $('stat-reset').addEventListener('click', () => {
        if (!state.metadata) return;
        state.filters = {}; state.offset = 0;
        state.from = String(state.metadata.years[0] || ''); state.to = String(state.metadata.years.at(-1) || '');
        renderControls(); loadData();
    });
    $('stat-views').addEventListener('click', event => {
        const button = event.target.closest('button[data-view]'); if (!button) return;
        state.view = button.dataset.view; updateUrl(); renderResults();
    });
    $('stat-prev').addEventListener('click', () => { state.offset = Math.max(0, state.offset - 50); loadData(); });
    $('stat-next').addEventListener('click', () => { state.offset += 50; loadData(); });
    $('stat-share').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(location.href); showNotice('پیوند انتخاب شما کپی شد.'); }
        catch (_) { showNotice('برای اشتراک، نشانی صفحه را از نوار مرورگر کپی کنید.'); }
    });
    $('stat-export').addEventListener('click', async () => {
        $('stat-export').disabled = true;
        try {
            const blob = await request('export', dataParams(), undefined, true);
            const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
            anchor.href = url; anchor.download = 'statistics.csv'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) { showNotice(err.message); }
        finally { $('stat-export').disabled = !state.data?.total_observations; }
    });
    onReady(init);
})();
