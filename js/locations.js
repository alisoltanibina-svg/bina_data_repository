// Location Information: stored province totals plus transient, viewport-driven Nearby results.
function locationMarkerSize(count, maximum) {
    return count == null ? 28 : Math.round(24 + 40 * Math.sqrt(Math.max(0, count) / Math.max(1, maximum)));
}

function locationCategoryIcon(category) {
    return PlaceUI.categoryIcon(category);
}

function locationNearbyPlan(category, center, zoom, config, bounds) {
    zoom = Math.floor(zoom);
    if (!category || !Number.isFinite(zoom) || zoom < config.min_zoom || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)
        || center.lat < 24 || center.lat > 41 || center.lng < 43 || center.lng > 64) return null;
    let radius = Number(config.radius_by_zoom[Math.min(19, zoom)]);
    if (bounds) {
        const origin = {latitude: center.lat, longitude: center.lng};
        const ne = bounds.getNorthEast(), sw = bounds.getSouthWest();
        const edgeDistances = [
            {latitude: ne.lat, longitude: center.lng}, {latitude: sw.lat, longitude: center.lng},
            {latitude: center.lat, longitude: ne.lng}, {latitude: center.lat, longitude: sw.lng}
        ].map(point => locationDistance(origin, point));
        const shortestEdge = Math.min(...edgeDistances);
        if (Number.isFinite(shortestEdge) && shortestEdge > 0) {
            // Fit inside the viewport, rather than covering its diagonal. Do not
            // impose a zoom-table floor that keeps an oversized circle on screen.
            radius = Math.min(100000, Math.max(10, Math.floor(shortestEdge * .85)));
        }
    }
    return {category, latitude: center.lat, longitude: center.lng, zoom: Math.min(19, zoom), radius};
}

function locationDistance(a, b) { return LocationDiscovery.distance(a, b); }

function keepLocationBasemapVisible(map) {
    const originals = new WeakMap(), layers = new Set();
    function nativeLevel(layer, zoom) {
        const original = originals.get(layer);
        // Retain the aligned parent tiles across Neshan dreamy's missing native
        // level 8, without changing the actual map or POI search zoom.
        const affected = map.options.maptype === 'dreamy' && Math.round(zoom) === 8 &&
            (layer.options.minZoom || 0) <= 8;
        const nativeZoom = affected ? Math.min(7, original.value ?? 7) : original.value;
        if (layer.options.maxNativeZoom === nativeZoom) return false;
        if (nativeZoom === undefined && !original.own) delete layer.options.maxNativeZoom;
        else layer.options.maxNativeZoom = nativeZoom;
        return true;
    }
    function follow(layer) {
        if (typeof layer.getTileUrl !== 'function' || typeof layer.getEvents !== 'function' || layers.has(layer)) return;
        if (!originals.has(layer)) originals.set(layer, {
            value: layer.options.maxNativeZoom, own: Object.hasOwn(layer.options, 'maxNativeZoom')
        });
        layers.add(layer);
        layer.options.keepBuffer = Math.max(3, layer.options.keepBuffer || 0);
        layer.options.updateWhenZooming = false;
        // Run native-level selection before the SDK's normal zoom handlers.
        // Rebind the same public Layer event handlers/context; Leaflet still
        // owns their cleanup. Its usual parent/child tile retention and fade
        // remain intact, instead of redraw() removing every loaded tile.
        const events = layer.getEvents();
        for (const name of ['zoom', 'zoomanim']) if (typeof events[name] === 'function') {
            map.off(name, events[name], layer);
            map.on(name, events[name], layer);
        }
        if (nativeLevel(layer, map.getZoom())) (events.zoom || events.viewreset)?.call(layer);
    }
    map.on('zoom', () => { for (const layer of layers) nativeLevel(layer, map.getZoom()); });
    map.on('zoomanim', event => { for (const layer of layers) nativeLevel(layer, event.zoom); });
    map.on('layeradd', event => follow(event.layer));
    map.on('layerremove', event => layers.delete(event.layer));
    map.on('unload', () => layers.clear());
    map.eachLayer(follow);
}

(function () {
    const state = {map: null, categories: [], selected: null, summary: null, counts: null,
        live: null, circle: null, config: null, store: null, timer: null, frame: null,
        rendered: new Map(), countsCache: new Map(), renderGeneration: 0, categoryGeneration: 0,
        countController: null, inflight: new Set(), nextAllowed: 0, queue: [], moving: false, viewportFrame: null,
        readyAt: 0, candidates: new Map(), failures: new Map(), deferrals: new Map(),
        region: null, viewKey: '', viewCredits: 0, visibleCount: 0, manualCount: 0, initialized: false, editor: null,
        provinces: null, outsideIran: null, provinceRenderer: null, provinceLoad: null};
    const number = new Intl.NumberFormat('fa-IR');
    const element = id => document.getElementById(id);
    const api = path => `${window.API_BASE_URL || ''}${path}`;
    const compact = () => !!window.matchMedia?.('(max-width: 767px)').matches;
    const overviewZoom = () => compact() ? 4 : 5;
    const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    const setStatus = message => {
        const status = element('locations-status');
        if (status.textContent !== message) status.textContent = message;
    };
    function showError(message) {
        element('locations-error-text').textContent = message;
        element('locations-error').hidden = false;
    }
    function clearError() { element('locations-error').hidden = true; }
    function loadProvinceBorders() {
        if (state.provinces || state.provinceLoad) return;
        const url = typeof SITE !== 'undefined' && SITE.staticFile ? SITE.staticFile('data/iran.geojson') : '../data/iran.geojson';
        state.provinceLoad = fetch(url, {credentials: 'same-origin'})
            .then(response => {
                if (!response.ok) throw new Error('Province boundaries unavailable');
                return response.json();
            })
            .then(data => {
                const rings = (data.features || []).flatMap(feature => {
                    const geometry = feature.geometry;
                    return geometry?.type === 'Polygon' ? geometry.coordinates
                        : geometry?.type === 'MultiPolygon' ? geometry.coordinates.flat() : [];
                });
                if (rings.length) {
                    // Match Atlas's 30% basemap over #e8f4fc, only outside Iran.
                    // One even-odd SVG path leaves every province and island clear
                    // without extra tiles, map instances, or per-zoom rebuilding.
                    const world = [[-180,-85.051129],[-180,85.051129],[180,85.051129],[180,-85.051129],[-180,-85.051129]];
                    state.outsideIran = L.geoJSON({type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [world, ...rings]}},
                        {pane: 'locations-province-borders', renderer: state.provinceRenderer, interactive: false,
                            stroke: false, fillColor: '#e8f4fc', fillOpacity: .7, fillRule: 'evenodd', smoothFactor: 1.5}).addTo(state.map);
                }
                state.provinces = L.geoJSON(data, {pane: 'locations-province-borders', renderer: state.provinceRenderer,
                    interactive: false, fill: false, color: '#737847', weight: 1.2, opacity: .75, smoothFactor: 1.5}).addTo(state.map);
            })
            .catch(() => showError('دریافت مرز استان‌ها انجام نشد. دوباره تلاش کنید.'))
            .finally(() => { state.provinceLoad = null; });
    }
    function cancelLive() {
        clearTimeout(state.timer); state.timer = null; state.queue = [];
        ++state.renderGeneration;
        if (state.frame != null) cancelAnimationFrame(state.frame);
        state.frame = null;
        // A dispatched request may already cost quota. Keep its valid result for
        // its original cell instead of throwing it away on every map movement.
    }
    function clearLive() {
        if (state.live) state.live.clearLayers();
        state.rendered.clear(); state.visibleCount = 0;
        if (state.circle) { state.circle.remove(); state.circle = null; }
    }
    function viewBounds(padding = 0) {
        const bounds = state.map.getBounds(), ne = bounds.getNorthEast(), sw = bounds.getSouthWest();
        const height = ne.lat - sw.lat, width = ne.lng - sw.lng;
        return {south: sw.lat - height * padding, north: ne.lat + height * padding,
            west: sw.lng - width * padding, east: ne.lng + width * padding};
    }
    function protectVisiblePoints() {
        // Leaflet bounds are identical for every point in this pass. Reading
        // them per record adds thousands of map projections on a loaded view.
        const bounds = viewBounds(.12), category = state.selected?.category;
        return point => point.category === category && LocationDiscovery.inside(point.place, bounds);
    }
    function updateCircle() {
        if (!state.region || state.map.getZoom() < state.config.min_zoom) {
            if (state.circle) state.circle.remove(); state.circle = null; return;
        }
        if (state.circle) {
            state.circle.setLatLng([state.region.latitude, state.region.longitude]).setRadius(state.region.radius);
            return;
        }
        state.circle = L.circle([state.region.latitude, state.region.longitude], {radius: state.region.radius,
            renderer: state.renderer, color: '#596315', weight: 1.5, dashArray: '5 5', fillOpacity: .02,
            interactive: false}).addTo(state.map);
    }
    function memoryStatus() {
        if (state.map && state.map.getZoom() < state.config.min_zoom) { setStatus('آمار استانی'); return; }
        if (!state.region) { setStatus('محدودهٔ ایران را انتخاب کنید.'); return; }
        const loading = state.queue.length || [...state.inflight].some(token => currentCell(token.cell));
        setStatus(`${number.format(state.visibleCount + state.manualCount)} مکان${loading ? ' · در حال جستجو…' : ''}`);
    }
    function placeMarker(place,recordKey) {
        const icon = L.icon({iconUrl: state.selected.icon_url, iconSize: [30, 30],
            iconAnchor: [15, 15], popupAnchor: [0, -16], className: 'locations-live-icon' + (place.tag ? ' locations-manual-icon' : '')});
        const marker = L.marker([place.latitude, place.longitude], {icon, title: place.name, keyboard: true})
            .bindPopup(() => {
                const label = document.createElement('div'); label.className = 'locations-live-popup';
                label.textContent = place.name;
                if(place.tag){const meta=document.createElement('p');const authors=place.contributors;
                    const author=place.tag==='added'?authors?.created_by?.name:authors?.last_edited_by?.name;
                    meta.textContent=(place.tag==='added'?'افزوده‌شده':'ویرایش‌شده')+' · '+(author||'ثبت‌کننده مشخص نیست');label.append(meta);}
                return label;
            });
        marker.on('click', () => { marker.closePopup?.(); state.editor?.inspect?.(place,marker); });
        return marker;
    }
    function groupMarker(group) {
        if (group.items.length === 1) return placeMarker(group.items[0].place,group.items[0].key);
        const size = compact() ? 36 : 48;
        const node = document.createElement('div'); node.className = 'locations-cluster';
        const icon = document.createElement('img'); icon.src = state.selected.icon_url; icon.alt = '';
        const count = document.createElement('strong'); count.textContent = number.format(group.items.length);
        group.countLabel = count;
        node.append(icon, count);
        return L.marker([group.latitude, group.longitude], {icon: L.divIcon({html: node,
            className: 'locations-cluster-marker', iconSize: [size, size], iconAnchor: [size / 2, size / 2]}),
            title: `${count.textContent} مکان یافت‌شده`, keyboard: true})
            .on('click', () => {
                const latitudes = group.items.map(item => item.place.latitude), longitudes = group.items.map(item => item.place.longitude);
                const south = Math.min(...latitudes), north = Math.max(...latitudes), west = Math.min(...longitudes), east = Math.max(...longitudes);
                if (south === north && west === east) state.map.setView([south, west], Math.min(19, state.map.getZoom() + 2));
                else state.map.fitBounds([[south, west], [north, east]], {padding: [40, 40], maxZoom: Math.min(19, state.map.getZoom() + 3)});
            });
    }
    function syncVisiblePoints(refreshOverlay = true) {
        if (!state.selected || !state.store || state.moving || document.hidden || state.map.getZoom() < state.config.min_zoom) return;
        state.store.prune(protectVisiblePoints());
        const records = state.store.records(state.selected.category);
        const bounds = viewBounds(.08), zoom = state.map.getZoom();
        const merged = state.editor?.merge ? state.editor.merge(records, bounds, zoom, state.region) : records;
        const groups = LocationDiscovery.groups(merged, bounds, zoom, {maxMarkers: compact() ? 250 : Infinity});
        const desired = new Map(groups.map(group => [group.key, group]));
        state.visibleCount = groups.reduce((sum, group) => sum + group.items.length, 0);
        const pending = groups.filter(group => state.rendered.get(group.key)?.signature !== group.signature);
        const obsolete = [...state.rendered].filter(([key]) => !desired.has(key));
        const generation = ++state.renderGeneration;
        if (state.frame != null) cancelAnimationFrame(state.frame);
        let offset = 0, removed = 0;
        function drawBatch() {
            state.frame = null;
            if (generation !== state.renderGeneration || document.hidden) return;
            const started = now(), limit = compact() ? 16 : 50;
            let drawn = 0;
            while (offset < pending.length && drawn < limit) {
                const group = pending[offset++];
                const old = state.rendered.get(group.key);
                if (old?.group.countLabel && group.items.length > 1) {
                    // Keep the cluster element and click handler alive while its
                    // members/count change, instead of flashing a replacement.
                    Object.assign(old.group, group);
                    old.group.countLabel.textContent = number.format(group.items.length);
                    old.marker.setLatLng([group.latitude, group.longitude]);
                    const title = `${old.group.countLabel.textContent} مکان یافت‌شده`;
                    old.marker.options.title = title;
                    const icon = old.marker.getElement?.(); if (icon) icon.title = title;
                    old.signature = group.signature;
                } else {
                    const marker = groupMarker(group).addTo(state.live);
                    if (old) state.live.removeLayer(old.marker);
                    state.rendered.set(group.key, {marker, signature: group.signature, group});
                }
                ++drawn;
                if (now() - started >= 6) break;
            }
            while (offset === pending.length && removed < obsolete.length && drawn < limit && now() - started < 6) {
                const [key, entry] = obsolete[removed++];
                state.live.removeLayer(entry.marker); state.rendered.delete(key); ++drawn;
            }
            if (offset < pending.length || removed < obsolete.length) state.frame = requestAnimationFrame(drawBatch);
        }
        // Keep current markers until the replacement scene has been drawn.
        state.frame = requestAnimationFrame(drawBatch);
        memoryStatus();
        if (refreshOverlay && state.editor) state.editor.schedule(state.selected);
    }
    async function readResponse(response) {
        if (response.status === 401 || response.status === 403) {
            if (typeof setAuthNext === 'function') setAuthNext({page: 'locations', search: ''});
            window.location.assign(authLoginUrl());
            throw new Error('ورود به حساب کاربری لازم است.');
        }
        const payload = await response.json();
        if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'دریافت اطلاعات انجام نشد.');
        return payload;
    }
    function syncCategorySelection() {
        for (const button of element('location-categories').children) {
            if (!button.dataset?.category) continue;
            const active = button.dataset.category === state.selected?.category;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        }
    }
    function setSearchOpen(open) {
        const toggle = element('locations-search-toggle'), search = element('location-category-search');
        toggle.setAttribute('aria-expanded', String(open));
        element('locations-sidebar').classList.toggle('is-search-open', open);
        if (open) search.focus();
        else { search.blur(); search.value = ''; renderCategories(); }
    }
    function renderCategories() {
        const root = element('location-categories');
        const scroll = root.scrollLeft;
        root.replaceChildren();
        const query = element('location-category-search').value.trim();
        for (const category of state.categories.filter(item => item.title.includes(query) || item.category.includes(query))) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'locations-category';
            button.dataset.category = category.category;
            if(button.disabled)button.title='ثبت و ویرایش فعلاً فقط برای مسجد فعال است.';
            button.classList.toggle('is-active', state.selected && category.category === state.selected.category);
            button.setAttribute('aria-pressed', String(!!state.selected && category.category === state.selected.category));
            const icon = document.createElement('img');
            icon.src = category.icon_url; icon.alt = ''; icon.loading = 'lazy';
            icon.addEventListener('error', () => { icon.style.visibility = 'hidden'; });
            const label = document.createElement('span'); label.textContent = category.title;
            button.append(icon, label);
            button.addEventListener('click', () => selectCategory(category));
            root.append(button);
        }
        if (!root.childElementCount) {
            const message = document.createElement('p');
            message.textContent = state.categories.length ? 'نوع مکانی با این نام پیدا نشد.' : 'هنوز نوع مکانی برای نمایش منتشر نشده است.';
            root.append(message);
        }
        root.scrollLeft = scroll;
    }
    function renderSummary(payload) {
        state.summary.clearLayers();
        const maximum = Math.max(1, ...payload.provinces.map(province => province.count || 0));
        for (const province of payload.provinces) {
            const scale = compact() ? .75 : 1;
            const size = Math.round(locationMarkerSize(province.count, maximum) * scale);
            const node = document.createElement('div');
            node.className = 'locations-summary-marker' + (province.count == null ? ' is-unknown' : '');
            const icon = document.createElement('img');
            icon.src = state.selected.icon_url; icon.alt = ''; icon.width = size; icon.height = size;
            const count = document.createElement('strong');
            count.textContent = province.count == null ? 'نامشخص' : number.format(province.count);
            const name = document.createElement('small'); name.textContent = province.province;
            node.append(icon, count, name);
            L.marker([province.latitude, province.longitude], {icon: L.divIcon({html: node, className: '',
                iconSize: [100, size + 52], iconAnchor: [50, size / 2]}),
                title: `${province.province}؛ ${count.textContent}`})
                .on('click', () => state.map.setView([province.latitude, province.longitude], state.config.min_zoom))
                .addTo(state.summary);
        }
    }
    async function selectCategory(category, fresh = false) {
        if (!fresh && state.selected?.category === category.category && state.counts) { scheduleViewport(); return; }
        const generation = ++state.categoryGeneration;
        cancelLive(); clearLive(); clearError();
        if (state.countController) state.countController.abort();
        state.countController = new AbortController();
        state.selected = category; state.counts = null;
        state.summary.clearLayers();
        if (compact() && element('locations-search-toggle').getAttribute('aria-expanded') === 'true') setSearchOpen(false);
        else syncCategorySelection();
        element('locations-current-category').textContent = category.title;
        const cached = state.countsCache.get(category.category);
        if (!fresh && cached && Date.now() - cached.time < 60000) {
            state.counts = cached.payload; renderSummary(cached.payload); scheduleViewport(); return;
        }
        // Nearby discovery and retained markers do not depend on local count loading.
        scheduleViewport();
        try {
            const response = await fetch(api(`/api/poi-explore/counts?category=${encodeURIComponent(category.category)}${fresh ? '&fresh=true' : ''}`),
                {credentials: 'include', cache: 'no-store', signal: state.countController.signal});
            const payload = await readResponse(response);
            state.countsCache.set(category.category, {payload, time: Date.now()});
            if (generation !== state.categoryGeneration) return;
            state.counts = payload; renderSummary(payload);
            if (state.map.getZoom() < state.config.min_zoom) scheduleViewport();
        } catch (error) {
            if (error.name === 'AbortError' || generation !== state.categoryGeneration) return;
            showError(error.message);
        }
    }
    function scheduleViewport() {
        cancelViewport(); cancelLive(); state.moving = false;
        if (!state.map || !state.selected || document.hidden) return;
        const zoom = state.map.getZoom(), detailed = zoom >= state.config.min_zoom;
        if (!detailed) {
            state.region = null; state.candidates.clear();
            if (state.editor) state.editor.schedule(state.selected);
            if (state.map.hasLayer(state.live)) state.map.removeLayer(state.live);
            if (!state.map.hasLayer(state.summary)) state.summary.addTo(state.map);
            updateCircle(); setStatus('آمار استانی'); return;
        }
        if (state.map.hasLayer(state.summary)) state.map.removeLayer(state.summary);
        if (!state.map.hasLayer(state.live)) state.live.addTo(state.map);
        state.region = locationNearbyPlan(state.selected.category, state.map.getCenter(), zoom, state.config, state.map.getBounds());
        syncVisiblePoints(); updateCircle();
        if (!state.region) { setStatus('محدودهٔ ایران را انتخاب کنید.'); return; }
        const focused = LocationDiscovery.candidates(state.region, state.store.config.requests_per_view);
        const viewKey = focused.map(cell => cell.key).join('|') + '/' + Math.floor(Date.now() / state.store.config.cell_ttl_ms);
        if (viewKey !== state.viewKey) {
            state.viewKey = viewKey; state.viewCredits = state.store.config.requests_per_view;
            state.failures.clear(); state.deferrals.clear();
            state.viewCredits -= [...state.inflight].filter(token => focused.some(cell => cell.key === token.cell.key)).length;
        }
        state.candidates = new Map(focused.map(cell => [cell.key, cell]));
        state.readyAt = Date.now() + state.config.debounce_ms;
        requestNext();
    }
    function queueViewport() {
        // Leaflet emits zoomend and moveend for the same gesture (and resize
        // may follow). Process their final scene once, before the next paint.
        if (state.viewportFrame != null) return;
        state.viewportFrame = requestAnimationFrame(() => {
            state.viewportFrame = null;
            scheduleViewport();
        });
    }
    function cancelViewport() {
        if (state.viewportFrame != null) cancelAnimationFrame(state.viewportFrame);
        state.viewportFrame = null;
    }
    function currentCell(cell) {
        return state.region && state.selected?.category === cell.category && state.candidates.has(cell.key)
            && LocationDiscovery.distance(cell, state.region) + cell.radius <= state.region.radius + 1;
    }
    function requestNext() {
        clearTimeout(state.timer); state.timer = null;
        state.queue = !state.region || !state.viewCredits ? [] : state.store.plan(state.region)
            .filter(cell => currentCell(cell) && (state.failures.get(cell.key) || 0) < 2 && (state.deferrals.get(cell.key) || 0) < 3)
            .slice(0, state.viewCredits);
        memoryStatus();
        // Keep already-paid results in memory, but allow a fresh area to start
        // while one obsolete request is slow. Never accumulate an unbounded queue.
        if (document.hidden || state.moving || !state.selected || state.inflight.size >= 2 || !state.queue.length) return;
        state.queue.sort((a,b) => (state.store.cells.get(a.key)?.retryAt || 0) - (state.store.cells.get(b.key)?.retryAt || 0));
        const cell = state.queue[0], record = state.store.cells.get(cell.key);
        const wait = Math.max(0, state.readyAt - Date.now(), state.nextAllowed - Date.now(), (record?.retryAt || 0) - Date.now());
        state.timer = setTimeout(() => {
            state.timer = null;
            if (document.hidden || state.moving || state.inflight.size >= 2 || !currentCell(cell)) return;
            if (state.viewCredits && state.store.begin(cell)) { --state.viewCredits; requestNearby(cell); }
            requestNext();
        }, wait);
    }
    async function requestNearby(cell) {
        const controller = new AbortController(), token = {controller, cell};
        state.inflight.add(token);
        const timeout = setTimeout(() => controller.abort(), 8000);
        state.nextAllowed = Date.now() + state.config.interval_ms;
        let status = 0;
        try {
            const response = await fetch(api('/api/poi-explore/nearby'), {method: 'POST', credentials: 'include', cache: 'no-store',
                signal: controller.signal, headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
                    category: cell.category, latitude: cell.latitude, longitude: cell.longitude, zoom: cell.zoom, radius_m: cell.radius})});
            if (!state.inflight.has(token)) return;
            status = response.status;
            if (status === 429) {
                const payload = await response.json().catch(() => ({}));
                if (!state.inflight.has(token)) return;
                const header = response.headers.get('Retry-After');
                const seconds = Number(header || payload.retry_after || payload.detail?.retry_after);
                const date = header ? Date.parse(header) : NaN;
                const delay = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000
                    : Number.isFinite(date) ? Math.max(1000, date - Date.now()) : 60000;
                state.nextAllowed = Math.max(state.nextAllowed, Date.now() + delay);
                const denied = payload.detail?.provider_dispatched === false || payload.detail?.code === 'rate-limit';
                if (denied) state.store.defer(cell, delay);
                else state.store.fail(cell, 'unavailable', delay);
                if (currentCell(cell) && denied) {
                    ++state.viewCredits;
                    state.deferrals.set(cell.key, (state.deferrals.get(cell.key) || 0) + 1);
                    if (state.deferrals.get(cell.key) >= 3) showError('جستجو فعلاً در دسترس نیست. دوباره تلاش کنید.');
                }
                return;
            }
            const payload = await readResponse(response);
            if (!state.inflight.has(token)) return;
            state.store.finish(cell, payload, protectVisiblePoints());
            if (!document.hidden && !state.moving && state.map.getZoom() >= state.config.min_zoom && state.selected?.category === cell.category) {
                clearError(); syncVisiblePoints();
            }
        } catch (error) {
            if (!state.inflight.has(token)) return;
            const delay = 1500 + Math.floor(Math.random() * 500);
            state.store.fail(cell, 'failed', delay);
            if (currentCell(cell)) {
                state.failures.set(cell.key, (!status || status >= 500) ? (state.failures.get(cell.key) || 0) + 1 : 2);
                if (!document.hidden && !state.moving) showError('جستجو انجام نشد. دوباره تلاش کنید.');
            }
        } finally {
            clearTimeout(timeout);
            if (state.inflight.delete(token)) requestNext();
        }
    }
    async function initialize() {
        if (state.initialized) return;
        state.initialized = true;
        try {
            const [configResponse, initResponse] = await Promise.all([
                fetch(api('/api/maps/config'), {credentials: 'include', cache: 'no-store'}),
                fetch(api('/api/poi-explore/init'), {credentials: 'include', cache: 'no-store'})]);
            const [mapConfig, init] = await Promise.all([readResponse(configResponse), readResponse(initResponse)]);
            if (typeof L === 'undefined') throw new Error('بارگذاری نقشهٔ نشان انجام نشد.');
            state.config = init.live;
            state.categories = init.categories.map(category => ({...category, icon_url: locationCategoryIcon(category)}));
            state.store = new LocationDiscovery.Store(init.live.discovery);
            state.map = new L.Map('locations-map', {key: mapConfig.key, maptype: mapConfig.maptype,
                minZoom: 4, maxZoom: 19, zoomControl: true, zoomSnap: .25, zoomDelta: .5,
                zoomAnimation: !reducedMotion(), markerZoomAnimation: !reducedMotion(),
                fadeAnimation: !reducedMotion(),
                onMaptypeSwitched() {
                    // The SDK can finish its initial background setup after our
                    // overlays mount and remove those overlays in the process.
                    // Restore them after that switch, before the next gesture.
                    requestAnimationFrame(() => {
                        if (!state.map || !state.renderer) return;
                        for (const layer of [state.provinceRenderer, state.outsideIran, state.provinces, state.renderer]) {
                            if (layer && !state.map.hasLayer(layer)) layer.addTo(state.map);
                        }
                        queueViewport();
                    });
                }}).setView([32, 53.5], overviewZoom());
            state.map.attributionControl.setPrefix(false);
            keepLocationBasemapVisible(state.map);
            // One non-interactive SVG path is sufficient for the boundary.
            // Keep its renderer mounted independently of marker layer switches.
            const boundaryPane = state.map.createPane('locations-search-boundary');
            boundaryPane.style.zIndex = '350';
            boundaryPane.style.pointerEvents = 'none';
            state.renderer = L.svg({pane: 'locations-search-boundary', padding: .2}).addTo(state.map);
            // A persistent, non-interactive outline layer stays below the search
            // circle and place markers; neither category changes nor zooms reload it.
            const provincePane = state.map.createPane('locations-province-borders');
            provincePane.style.zIndex = '340';
            provincePane.style.pointerEvents = 'none';
            state.provinceRenderer = L.svg({pane: 'locations-province-borders', padding: .2}).addTo(state.map);
            state.summary = L.layerGroup().addTo(state.map);
            state.live = L.layerGroup().addTo(state.map);
            if (typeof LocationEditor === 'function') state.editor = LocationEditor({
                map: state.map, categories: state.categories, canEdit: init.permissions?.can_edit === true,
                getScene() {
                    const bounds = viewBounds(.08);
                    const clipped = {south: Math.max(24,bounds.south),north: Math.min(41,bounds.north),west: Math.max(43,bounds.west),east: Math.min(64,bounds.east)};
                    return {bounds: clipped,zoom: state.map.getZoom(),records: state.selected ? state.store.records(state.selected.category)
                        .filter(record => LocationDiscovery.inside(record.place,bounds)) : [],
                        plan: state.selected ? locationNearbyPlan(state.selected.category,state.map.getCenter(),state.map.getZoom(),state.config,state.map.getBounds()) : null};
                },
                onOverlayChange() { syncVisiblePoints(false); },
                async onSelectCategory(name) {
                    const category=state.categories.find(item=>item.category===name);
                    if(category)await selectCategory(category);
                }

            });
            state.map.on('movestart', () => { state.moving = true; cancelViewport(); cancelLive(); state.editor?.cancelPending?.(); });
            state.map.on('moveend', queueViewport);
            state.map.on('zoomend', queueViewport);
            state.map.on('resize', queueViewport);
            if (typeof ResizeObserver !== 'undefined') {
                let width = element('locations-map').clientWidth, height = element('locations-map').clientHeight;
                new ResizeObserver(entries => {
                    const box = entries[0].contentRect;
                    if (Math.round(box.width) === width && Math.round(box.height) === height) return;
                    width = Math.round(box.width); height = Math.round(box.height);
                    state.map.invalidateSize({animate: false, pan: false});
                }).observe(element('locations-map'));
            }
            renderCategories();
            setStatus(state.categories.length ? 'نوع مکان را انتخاب کنید.' : 'نوع مکانی موجود نیست.');
            clearError();
            loadProvinceBorders();
            const linkedVenue=new URLSearchParams(window.location.search||'').get('venue');
            if(linkedVenue && /^[a-f0-9-]{36}$/i.test(linkedVenue)) state.editor?.open?.(linkedVenue);
            const relocateVenue=new URLSearchParams(window.location.search||'').get('relocate');
            if(relocateVenue && /^[a-f0-9-]{36}$/i.test(relocateVenue)) state.editor?.relocate?.(relocateVenue);
            else if(new URLSearchParams(window.location.search||'').get('resume')==='registration') state.editor?.resume?.();
        } catch (error) { state.initialized = false; showError(error.message); setStatus('راه‌اندازی اطلاعات مکانی انجام نشد.'); }
    }
    function start() {
        element('location-category-search').addEventListener('input', renderCategories);
        const searchToggle = element('locations-search-toggle');
        searchToggle.addEventListener('click', () => {
            setSearchOpen(searchToggle.getAttribute('aria-expanded') !== 'true');
        });
        element('locations-home').addEventListener('click', () => state.map && state.map.setView([32, 53.5], overviewZoom()));
        element('locations-retry').addEventListener('click', () => {
            clearError();
            state.viewKey = '';
            if (!state.map) initialize();
            else {
                loadProvinceBorders();
                if (state.selected && !state.counts) selectCategory(state.selected);
                else scheduleViewport();
            }
        });
        element('locations-geolocate').addEventListener('click', () => {
            if (!navigator.geolocation || !state.map) { showError('موقعیت‌یابی در این مرورگر در دسترس نیست.'); return; }
            navigator.geolocation.getCurrentPosition(position => {
                const {latitude, longitude} = position.coords;
                if (latitude < 24 || latitude > 41 || longitude < 43 || longitude > 64) { showError('موقعیت شما خارج از محدودهٔ ایران است.'); return; }
                state.map.setView([latitude, longitude], 15);
            }, () => showError('دسترسی به موقعیت فراهم نشد؛ نقشه را به محل مورد نظر ببرید.'), {timeout: 7000, maximumAge: 0});
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) { cancelViewport(); cancelLive(); state.editor?.cancelPending?.(); }
            else { state.viewKey = ''; scheduleViewport(); }
        });
        window.addEventListener('pagehide', () => {
            cancelViewport(); cancelLive();
            for (const token of state.inflight) { token.controller.abort(); state.store.abandon(token.cell); }
            state.inflight.clear();
        });
        window.addEventListener('pageshow', () => { if (state.map) { state.viewKey = ''; scheduleViewport(); } });
        if (typeof window.binaWhenAuthReady === 'function') window.binaWhenAuthReady(ok => { if (ok) initialize(); });
        else initialize();
    }
    onReady(start);
})();
