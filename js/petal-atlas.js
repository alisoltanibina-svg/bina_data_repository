// The Atlas already filters these rows to the latest published year of each topic.
// The order here is geometric, independent of the order in either API response.
function createPetalAtlas(latestByTopic, selectProvince, fa) {
    'use strict';
    const domains = [
        ['معنویت و ارزش‌های دینی', '#1B5E20'],
        ['زندگی خانوادگی', '#6528F7'],
        ['مصرف فرهنگی و رسانه‌ای', '#FF4D4D'],
        ['همبستگی و سرمایه اجتماعی', '#4A628A'],
        ['دانش و سرمایه انسانی', '#A47251'],
        ['معیشت و فرهنگ اقتصادی', '#1A2A80'],
        ['رفاه و عدالت اجتماعی', '#FF7D29'],
        ['مسائل اجتماعی', '#D3CA79']
    ];
    // Fixed display anchors from Petal-Atlas-Astra. They are not polygon centroids.
    const centers = [
        ['هرمزگان',363,465], ['بوشهر',211.7,423], ['کهگیلویه و بویراحمد',175.9,361.7],
        ['فارس',272.3,386], ['اصفهان',269.7,256.2], ['سمنان',345.8,195.9],
        ['گلستان',321.1,86.6], ['مازندران',250.4,92.5], ['تهران',290.9,150.8],
        ['مرکزی',158.4,191.8], ['یزد',338.6,273.4], ['چهارمحال و بختیاری',228.8,314.5],
        ['خوزستان',114.7,325.8], ['لرستان',128.2,256.1], ['ایلام',57.5,262.1],
        ['اردبیل',107.6,11], ['قم',199,250.1], ['همدان',87.7,197.8],
        ['زنجان',117.9,133.5], ['قزوین',229.2,185.8], ['آذربایجان غربی',6.6,81.2],
        ['آذربایجان شرقی',77.3,75.2], ['کرمانشاه',16.9,203.8], ['گیلان',148.1,69.2],
        ['کردستان',47.1,139.5], ['خراسان جنوبی',458,275], ['خراسان رضوی',429,166],
        ['خراسان شمالی',390,103.9], ['سیستان و بلوچستان',502,435], ['کرمان',392,377],
        ['البرز',188.6,127.5]
    ].sort(([a],[b]) => a.localeCompare(b,'fa'));

    const profiles = new Map(centers.map(([name]) => [name, Array(domains.length).fill(null)]));
    const years = domains.map(([topic], index) => {
        const records = latestByTopic[topic] || [];
        for (const {province_name, index_score} of records) {
            const values = profiles.get(province_name);
            if (!values || (typeof index_score !== 'number' &&
                !(typeof index_score === 'string' && index_score.trim()))) continue;
            const score = Number(index_score);
            if (Number.isFinite(score) && score >= 0 && score <= 100) values[index] = score;
        }
        return records[0]?.year;
    });
    if (![...profiles.values()].some(values => values.some(v => v !== null))) return null;

    const get = id => document.getElementById(id);
    const map = get('petal-map');
    const picker = get('home-geo-province');
    picker.replaceChildren(...centers.map(([name]) => new Option(name,name)));
    const empty = Array(domains.length).fill(null);
    const flowers = new Map();
    const rows = [];
    let pinned, preview, locked = -1;

    function svg(tag, attrs, parent) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value);
        parent.append(el);
        return el;
    }

    function outline(paths) {
        // Reuse the home map's projected data/iran.geojson paths at the layout's scale.
        const borders = get('petal-borders');
        borders.replaceChildren();
        borders.setAttribute('transform','translate(-1.2 -7.6) scale(1.723 1.73)');
        for (const path of paths.values()) svg('path', {d:path.getAttribute('d')}, borders);
    }

    function drawPetal(group, score, index) {
        if (score === null) {
            svg('path', {d:'M0,-8 L0,-18', class:'petal-missing'}, group);
            return;
        }
        const r = 5 + .285 * score, w = .37 * r;
        const d = `M0,-3 Q${-w},${-.55*r} 0,${-r} Q${w},${-.55*r} 0,-3 Z`;
        const path = svg('path', {d}, group);
        if (index === 7) {
            path.setAttribute('stroke','#978b3d');
            path.setAttribute('stroke-width','.55');
        }
        if (r >= 8) svg('path', {class:'petal-vein',d:`M0,-5 L0,${-.8*r}`}, group);
    }

    function inspect(name) {
        const flower = flowers.get(name);
        const values = profiles.get(name) || empty;
        get('petal-name').textContent = flower ? name : 'یک استان را انتخاب کنید';
        get('petal-detail').setAttribute('href', flower ? '#' + flower.id : '');
        rows.forEach(({value}, i) => {
            value.textContent = values[i] === null ? 'داده موجود نیست' : fa(values[i]);
            value.classList.toggle('missing', values[i] === null);
        });
    }

    function showPreview(name) {
        flowers.get(preview)?.group.classList.remove('preview');
        preview = name;
        flowers.get(name)?.group.classList.add('preview');
        inspect(name || pinned);
    }

    function select(name) {
        pinned = name;
        picker.value = name;
        for (const [key, flower] of flowers) flower.group.setAttribute('aria-pressed',String(key === name));
        showPreview(null);
        if (zoom > 1 && flowers.has(name)) centerOn(flowers.get(name));
    }

    function pin(name) {
        if (pinned === name) select(name);
        else selectProvince(name);
    }

    function emphasize(index) {
        for (const {marks} of flowers.values()) marks.forEach((group,i) =>
            group.classList.toggle('muted',index >= 0 && i !== index));
        rows.forEach(({button},i) => {
            button.classList.toggle('emphasized',i === index);
            button.setAttribute('aria-pressed',String(i === locked));
        });
    }

    domains.forEach(([topic,color],i) => {
        const button = document.createElement('button');
        button.type = 'button';
        const swatch = document.createElement('i');
        swatch.style.backgroundColor = color;
        const year = document.createElement('small');
        year.textContent = years[i] ? fa(years[i]) : '—';
        const value = document.createElement('b');
        button.append(swatch,topic,year,value);
        // Opening the panel scrolls rows under the pointer. Wait for actual movement.
        let hovering = false;
        button.onpointermove = event => {
            if (!hovering && event.pointerType === 'mouse') {
                hovering = true;
                emphasize(i);
            }
        };
        button.onfocus = () => emphasize(i);
        button.onpointerleave = () => { hovering = false; emphasize(locked); };
        button.onblur = () => emphasize(locked);
        button.onclick = () => {
            locked = locked === i ? -1 : i;
            emphasize(locked);
        };
        get('petal-domains').append(button);
        rows.push({button,value});
    });

    centers.forEach(([name,x,y],index) => {
        const group = svg('g', {
            class:'petal-province', transform:`translate(${x} ${y})`, tabindex:0,
            role:'button', 'aria-label':name
        },get('petal-flowers'));
        const id = 'petal-flower-' + index;
        const face = svg('g',{id},group);
        svg('circle',{r:34,class:'petal-rim'},face);
        const values = profiles.get(name);
        const marks = domains.map(([,color],i) => {
            const part = svg('g',{transform:'rotate(' + 45*i + ')',fill:color,class:'petal-mark'},face);
            drawPetal(part,values[i],i);
            return part;
        });
        svg('circle',{r:3.8,class:'petal-center'},face);
        const flower = {id,group,x,y,marks};
        flowers.set(name,flower);
        group.onpointermove = event => {
            if (!drag && preview !== name && event.pointerType === 'mouse') showPreview(name);
        };
        group.onfocus = () => {
            if (zoom > 1 && group.matches(':focus-visible')) centerOn(flower);
            showPreview(name);
        };
        group.onpointerleave = group.onblur = () => { if (preview === name) showPreview(null); };
        group.onclick = () => { if (!moved) pin(name); };
        group.onkeydown = event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            pin(name);
        };
    });

    picker.onchange = () => pin(picker.value);
    // Zoom around the selection. Constrain panning to the original viewBox.
    const base = {x:-35,y:-31,width:635,height:574};
    let zoom = 1, drag, moved = false;
    function setView(x,y) {
        const width = base.width / zoom, height = base.height / zoom;
        x = Math.max(base.x, Math.min(x, base.x + base.width - width));
        y = Math.max(base.y, Math.min(y, base.y + base.height - height));
        map.setAttribute('viewBox',[x,y,width,height].join(' '));
        map.classList.toggle('zoomed',zoom > 1);
        get('petal-plus').disabled = zoom === 4;
        get('petal-minus').disabled = get('petal-reset').disabled = zoom === 1;
    }
    function centerOn(point) {
        setView(point.x - base.width/(2*zoom), point.y - base.height/(2*zoom));
    }
    function setZoom(level) {
        zoom = level;
        centerOn(flowers.get(pinned) || {x:282.5,y:256});
    }
    get('petal-plus').onclick = () => setZoom(Math.min(4,zoom + 1));
    get('petal-minus').onclick = () => setZoom(Math.max(1,zoom - 1));
    get('petal-reset').onclick = () => setZoom(1);
    map.onkeydown = event => {
        if (zoom === 1) return;
        const offsets = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
        const delta = offsets[event.key];
        if (!delta) return;
        event.preventDefault();
        const {x,y} = map.viewBox.baseVal;
        setView(x + delta[0]*80/zoom, y + delta[1]*80/zoom);
    };
    map.onpointerdown = event => {
        moved = false;
        if (zoom === 1 || !event.isPrimary || event.button !== 0) return;
        const {x,y} = map.viewBox.baseVal;
        drag = {x,y,id:event.pointerId,left:event.clientX,top:event.clientY,scale:map.getScreenCTM().a};
    };
    map.onpointermove = event => {
        if (!drag || drag.id !== event.pointerId) return;
        const dx = event.clientX - drag.left, dy = event.clientY - drag.top;
        if (!moved && Math.hypot(dx,dy) < 5) return;
        moved = true;
        map.setPointerCapture(event.pointerId);
        setView(drag.x - dx/drag.scale,drag.y - dy/drag.scale);
    };
    map.onpointerup = map.onpointercancel = map.onlostpointercapture = () => { drag = null; };
    setZoom(1);
    emphasize(-1);
    return {
        select, outline,
        close() {
            showPreview(null);
            emphasize(locked);
            setZoom(1);
        }
    };
}
