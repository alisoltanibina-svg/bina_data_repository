(() => {
    const byId = id => document.getElementById(id);
    const region = byId('region'), year = byId('year'), ageYear = byId('age-year');
    const fmt = value => value == null ? '—' : value.toLocaleString('fa-IR', {maximumFractionDigits:2});
    const yearLabel = y => Number(y).toLocaleString('fa-IR', {useGrouping:false});
    const percent = (part, total) => total ? fmt(100 * part / total) + '٪' : '—';
    const normalize = name => name.replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\s\u200c]/g,'');
    const compareName = (a,b) => a.name.localeCompare(b.name, 'fa');
    const country = byId('country');
    let regions, national, provinces, chart, pair = 1, showAll = false;
    const shapes = new Map();
    const selected = () => regions[region.value];

    function setYears(select, data, preferred) {
        const years = Object.keys(data).sort((a,b) => b-a);
        select.replaceChildren(...years.map(y => new Option(yearLabel(y),y)));
        if (years.includes(preferred)) select.value = preferred;
        select.disabled = !years.length;
    }

    function choose(key, scroll = false) {
        if (!Object.hasOwn(regions,key)) return;
        region.value = key;
        const item = selected();
        showAll = !shapes.has(key);
        const title = shapes.has(key) ? 'استان ' + item.name : item.name;
        byId('province-title').textContent = title;
        byId('active-place').textContent = title;
        document.title = 'نمایه جمعیتی ' + title + ' | دیده‌بان فرهنگ';
        document.querySelectorAll('.area').forEach(el => el.textContent = item.name);
        setYears(year, item.population, year.value);
        setYears(ageYear, item.pyramid, year.value);
        byId('structure').hidden = !ageYear.value;
        byId('age-link').hidden = !ageYear.value;
        byId('history-link').hidden = !year.value;
        byId('history').hidden = !year.value;
        update();
        if (scroll) byId('overview').scrollIntoView();
    }

    function drawMap(features) {
        for (const {geometry, properties} of features) {
            const name = properties.ProvincNam, key = normalize(name);
            if (!Object.hasOwn(regions,key)) continue;
            const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
            const path = document.createElementNS(country.namespaceURI, 'path');
            path.setAttribute('d', polygons.flat().map(ring => 'M' + ring.map(([x,y]) =>
                ((x-44)*17).toFixed(2) + ',' + ((40-y)*20).toFixed(2)).join('L') + 'Z').join(''));
            country.append(path);
            shapes.set(key,path);
            regions[key].name = name;
            path.dataset.key = key;
            path.setAttribute('aria-label', name);
            path.onclick = () => { if (showAll) choose(key); };
            path.onkeydown = event => {
                if (showAll && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    choose(key);
                    byId('map-mode').focus({preventScroll:true});
                }
            };
            path.onmouseenter = path.onfocus = () => {
                if (!showAll) return;
                const value = regions[key].population[year.value];
                byId('map-caption').textContent = name + ' · ' + (value == null ? 'بدون داده' : fmt(value) + ' نفر');
            };
            path.onmouseleave = path.onblur = resetCaption;
        }
    }

    function resetCaption() {
        byId('map-caption').textContent = showAll ?
            'برای مشاهده نمایه، استان را روی نقشه انتخاب کنید.' : selected().name;
    }

    function renderMap(max) {
        const focus = shapes.get(region.value);
        const toggle = byId('map-mode');
        toggle.hidden = !focus || shapes.size < 2;
        toggle.textContent = showAll ? 'بازگشت به نقشه استان' : 'نمایش استان‌ها';
        byId('map-scale').hidden = !showAll || !year.value;
        country.parentElement.hidden = !shapes.size;
        country.setAttribute('aria-label',showAll ? 'انتخاب استان' : 'نقشه استان ' + selected().name);
        for (const [key,path] of shapes) {
            path.style.display = showAll || path === focus ? '' : 'none';
            path.setAttribute('role',showAll ? 'button' : 'img');
            if (showAll) {
                path.setAttribute('tabindex','0');
                path.setAttribute('aria-pressed',String(path === focus));
            } else {
                path.removeAttribute('tabindex');
                path.removeAttribute('aria-pressed');
            }
            const ratio = Math.sqrt((regions[key].population[year.value] || 0)/max);
            path.style.setProperty('--density', (ratio * 88) + '%');
        }
        // Fit only the visible boundaries, including small or geographically distant grants.
        if (shapes.size) {
            const {x,y,width,height} = country.getBBox();
            const pad = Math.max(width,height)*.06;
            country.setAttribute('viewBox',[x-pad,y-pad,width+pad*2,height+pad*2].join(' '));
        }
        resetCaption();
    }

    function compare() {
        const y = year.value, rows = provinces.filter(p => p.population[y] != null);
        const total = regions[national]?.population[y];
        const max = Math.max(1,...rows.map(p => p.population[y]));
        const order = byId('order').value;
        rows.sort((a,b) => order === 'name' ? compareName(a,b) :
            (order === 'high' ? 1 : -1) * (b.population[y]-a.population[y]));
        byId('compare-year').textContent = yearLabel(y);
        byId('comparison').hidden = rows.length < 2;
        byId('compare-link').hidden = rows.length < 2;
        byId('share').hidden = !total;
        const body = byId('provinces');
        body.replaceChildren();
        for (const item of rows) {
            const row = body.insertRow(), value = item.population[y];
            row.classList.toggle('current', item === selected());
            const button = document.createElement('button');
            button.textContent = item.name;
            button.onclick = () => choose(item.key,true);
            row.insertCell().append(button);
            const cell = row.insertCell();
            cell.textContent = fmt(value);
            cell.style.setProperty('--share', (value/max*100) + '%');
            if (total) row.insertCell().textContent = percent(value,total);
        }
        renderMap(max);
    }

    function historyChart() {
        const data = selected().population;
        const years = Object.keys(data).sort((a,b) => a-b);
        const change = i => i ? data[years[i]] - data[years[i-1]] : null;
        const index = years.indexOf(year.value), diff = change(index);
        byId('place').textContent = 'جمعیت ' + selected().name + (year.value ? ' در سال ' + yearLabel(year.value) : '');
        byId('total').textContent = fmt(data[year.value]);
        byId('delta').textContent = diff == null ? '' :
            (diff === 0 ? 'بدون تغییر' : percent(Math.abs(diff),data[years[index-1]]) + (diff > 0 ? ' افزایش' : ' کاهش')) +
            ' نسبت به سال ' + yearLabel(years[index-1]);
        const body = byId('series');
        body.replaceChildren();
        years.forEach((y,i) => {
            const row = body.insertRow(0);
            row.classList.toggle('current', y === year.value);
            [yearLabel(y),fmt(data[y]),fmt(change(i))].forEach(value => row.insertCell().textContent = value);
        });
        chart?.destroy();
        if (!years.length) return;
        const styles = getComputedStyle(document.documentElement);
        const color = key => styles.getPropertyValue('--brand-' + key).trim();
        const font = {family:'PeydaFaNumWeb',size:13};
        chart = new Chart(byId('trend'), {
            type:'line',
            data:{datasets:[{
                data:years.map(y => ({x:+y,y:data[y]})),
                borderColor:color('forest'), backgroundColor:color('sage')+'24',
                pointBackgroundColor:years.map(y => color(y === year.value ? 'copper' : 'forest')),
                pointRadius:years.map(y => y === year.value ? 6 : 2),
                fill:true, cubicInterpolationMode:'monotone', borderWidth:2
            }]},
            options:{
                responsive:true, maintainAspectRatio:false, animation:false,
                interaction:{mode:'nearest',axis:'x',intersect:false},
                plugins:{legend:{display:false},tooltip:{titleFont:font,bodyFont:font,callbacks:{
                    title:items => yearLabel(items[0].parsed.x), label:item => fmt(item.parsed.y) + ' نفر'
                }}},
                scales:{
                    x:{type:'linear',bounds:'data',grid:{display:false},ticks:{font,precision:0,maxTicksLimit:8,callback:yearLabel}},
                    y:{ticks:{font,maxTicksLimit:6,callback:value => fmt(value/1000000) + ' میلیون'}}
                }
            }
        });
    }

    function pyramid() {
        if (!ageYear.value) return;
        const note = byId('age-note');
        note.hidden = !year.value || year.value === ageYear.value;
        note.textContent = (selected().pyramid[year.value] ? '' :
            'برای سال ' + yearLabel(year.value) + ' داده سنی ثبت نشده است. ') +
            'هرم سنی و جدول ترکیب جمعیت مربوط به سال ' + yearLabel(ageYear.value) + ' هستند.';
        const rows = selected().pyramid[ageYear.value];
        const max = Math.max(1,...rows.flatMap(r => [r[pair],r[pair+1]]));
        const labels = ['مردان','زنان','شهری','روستایی'];
        const sum = (col, bands=rows) => bands.reduce((n,r) => n + r[col],0);
        const total = sum(1)+sum(2), places = sum(3)+sum(4);
        const body = byId('composition');
        body.replaceChildren();
        function add(label,count,base) {
            const tr = body.insertRow();
            [label,fmt(count),percent(count,base)].forEach(value => tr.insertCell().textContent = value);
        }
        labels.forEach((label,i) => add(label,sum(i+1),i < 2 ? total : places));
        for (const [label,start,end] of [['زیر ۱۵ سال',0,15],['۱۵ تا ۶۴ سال',15,65],['۶۵ سال و بیشتر',65,Infinity]]) {
            const bands = rows.filter(r => r[0] >= start && r[0] < end);
            add(label,sum(1,bands)+sum(2,bands),total);
        }
        const bar = value => `<span><b>${fmt(value)}</b><span><i style="width:${value/max*100}%"></i></span></span>`;
        byId('pyramid').innerHTML = `<div><strong>${labels[pair]}</strong>سن<strong>${labels[pair-1]}</strong></div>` +
            [...rows].reverse().map(r => {
                const age = r[0] === 80 ? '۸۰ و بیشتر' : fmt(r[0]) + ' تا ' + fmt(r[0]+4);
                return `<div>${bar(r[pair+1])}<span>${age}</span>${bar(r[pair])}</div>`;
            }).join('');
        byId('sex').setAttribute('aria-pressed',String(pair === 1));
        byId('residence').setAttribute('aria-pressed',String(pair === 3));
    }

    function update() {
        const bands = selected().pyramid[year.value];
        byId('province-facts').hidden = !bands?.length;
        if (bands?.length) {
            let urban=0, rural=0, total=0, young=0, older=0;
            for (const [age,male,female,city,village] of bands) {
                urban += city;
                rural += village;
                total += male+female;
                if (age < 15) young += male+female;
                if (age >= 65) older += male+female;
            }
            byId('urban-share').textContent = percent(urban,urban+rural);
            byId('young-share').textContent = percent(young,total);
            byId('older-share').textContent = percent(older,total);
        }
        historyChart();
        compare();
        pyramid();
    }

    function setupSectionMenu() {
        const links = [...byId('profile-sections').querySelectorAll('a')];
        const sections = links.map(link => byId(link.hash.slice(1)));
        function highlight() {
            const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) + 32;
            let active = 0;
            sections.forEach((section,i) => {
                if (!section.hidden && section.getBoundingClientRect().top <= top) active = i;
            });
            links.forEach((link,i) => {
                if (i === active) link.setAttribute('aria-current','location');
                else link.removeAttribute('aria-current');
            });
        }
        const initial = links.findIndex(link => !link.hidden && link.hash === location.hash);
        if (initial >= 0) sections[initial].scrollIntoView();
        window.addEventListener('scroll', highlight, {passive:true});
        new ResizeObserver(highlight).observe(byId('demography'));
        highlight();
    }

    async function init() {
        const status = byId('status');
        try {
            const [response, map] = await Promise.all([
                dashboardFetch((window.API_BASE_URL || '') + '/api/profiles/population', {credentials:'include',cache:'no-store'}),
                fetch(SITE.staticFile('data/iran.geojson')).then(r => r.json())
            ]);
            if (response.status === 403) {
                status.textContent = 'دسترسی به نمایه برای این حساب فعال نیست.';
                return;
            }
            if (!response.ok) throw Error(response.status);
            const data = await response.json();
            regions = data.regions;
            national = normalize(data.national);
            if (data.province_scope === 'selected') delete regions[national];
            drawMap(map.features);
            provinces = Object.entries(regions).filter(([key]) => key !== national).map(([key,item]) => {
                item.key = key;
                return item;
            }).sort(compareName);
            const historical = document.createElement('optgroup');
            historical.label = 'تقسیمات پیشین';
            for (const item of provinces) {
                const option = new Option(item.name,item.key);
                if (shapes.has(item.key)) region.add(option);
                else historical.append(option);
            }
            if (regions[national]) region.add(new Option(data.national,national));
            if (historical.children.length) region.append(historical);
            if (!region.length) {
                status.textContent = 'برای محدوده مجاز شما داده‌ای ثبت نشده است.';
                return;
            }
            byId('region-control').hidden = region.length < 2;
            byId('map-mode').onclick = () => { showAll = !showAll; compare(); };
            region.onchange = () => choose(region.value);
            year.onchange = () => {
                if (selected().pyramid[year.value]) ageYear.value = year.value;
                update();
            };
            ageYear.onchange = pyramid;
            byId('order').onchange = compare;
            byId('sex').onclick = () => { pair = 1; pyramid(); };
            byId('residence').onclick = () => { pair = 3; pyramid(); };
            document.querySelector('article').hidden = false;
            choose(region.value);
            status.hidden = true;
            setupSectionMenu();
        } catch (error) {
            console.error(error);
            document.querySelector('article').hidden = true;
            status.textContent = 'دریافت نمایه ممکن نشد. ';
            const retry = document.createElement('button');
            retry.textContent = 'تلاش دوباره';
            retry.onclick = () => location.reload();
            status.append(retry);
        }
    }
    window.binaWhenAuthReady(ok => { if (ok) init(); });
})();
