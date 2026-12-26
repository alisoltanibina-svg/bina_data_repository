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
    // Mainland anchors projected from data/iran.geojson. Every flower uses
    // Khorasan Razavi's original radius, independent of land area.
    const markerRadius = 28;
    const centers = [
        ['آذربایجان شرقی',76.62,68.08],
        ['آذربایجان غربی',21.41,29.35],
        ['اردبیل',123.06,55.55],
        ['اصفهان',238.28,223.53],
        ['البرز',202.19,130.5],
        ['ایلام',91.44,238.16],
        ['بوشهر',219.72,386.68],
        ['تهران',217.74,147.94],
        ['چهارمحال و بختیاری',198.51,270.97],
        ['خراسان جنوبی',440.17,244.26],
        ['خراسان رضوی',445.14,145.8],
        ['خراسان شمالی',376.22,79.26],
        ['خوزستان',144.62,279.7],
        ['زنجان',127.72,108.96],
        ['سمنان',324.34,150.34],
        ['سیستان و بلوچستان',486.29,431.57],
        ['فارس',281.18,389.41],
        ['قزوین',173.13,125.96],
        ['قم',209.13,172.16],
        ['کردستان',88.99,143.87],
        ['کرمان',394.6,340.45],
        ['کرمانشاه',66.12,183.5],
        ['کهگیلویه و بویراحمد',198.89,308.46],
        ['گلستان',325.11,88.97],
        ['گیلان',167.14,95.49],
        ['لرستان',117.44,216.87],
        ['مازندران',259.69,119.83],
        ['مرکزی',166.45,193.32],
        ['هرمزگان',405.17,466.81],
        ['همدان',137.32,161.74],
        ['یزد',318.06,266.88]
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
        for (const [name,path] of paths) {
            const region = svg('path', {d:path.getAttribute('d')}, borders);
            if (!flowers.has(name)) continue;
            const flower = flowers.get(name);
            flower.region = region;
            region.classList.toggle('highlighted',name === (preview || pinned));
            const marker = flower.group;
            region.onclick = marker.onclick;
            region.onpointermove = marker.onpointermove;
            region.onpointerleave = marker.onpointerleave;
        }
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
            path.setAttribute('stroke','#B76F42');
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
        for (const [key,flower] of flowers) {
            flower.region?.classList.toggle('highlighted',key === (name || pinned));
        }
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
            class:'petal-province', tabindex:0,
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
    // Separate crowded markers in screen space, starting from the true
    // anchors each time so zooming back out always restores the same layout.
    function layoutMarkers() {
        const radius = markerRadius / zoom;
        const gap = (2 * markerRadius + 4) / zoom;
        const points = Array.from(flowers.values(), flower => ({flower,x:flower.x,y:flower.y}));
        for (let pass = 0; pass < 160; pass++) {
            let overlap = 0;
            for (let i = 0; i < points.length; i++) {
                const a = points[i];
                for (let j = i + 1; j < points.length; j++) {
                    const b = points[j];
                    const dx = a.x - b.x, dy = a.y - b.y;
                    const distance = Math.hypot(dx,dy);
                    if (distance >= gap) continue;
                    overlap = Math.max(overlap, gap - distance);
                    const shift = (gap - distance) / (2 * distance);
                    a.x += dx * shift;
                    a.y += dy * shift;
                    b.x -= dx * shift;
                    b.y -= dy * shift;
                }
                a.x = Math.max(base.x + radius + 2, Math.min(a.x,base.x + base.width - radius - 2));
                a.y = Math.max(base.y + radius + 2, Math.min(a.y,base.y + base.height - radius - 2));
            }
            if (overlap < .01) break;
        }
        for (const {flower,x,y} of points) {
            const transform = `translate(${x} ${y}) scale(${radius / 34})`;
            flower.group.setAttribute('transform',transform);
            if (!flower.thumbnail) {
                flower.thumbnail = svg('use',{href:'#' + flower.id,transform},get('home-mini'));
            }
        }
    }
    function setZoom(level) {
        zoom = level;
        layoutMarkers();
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
