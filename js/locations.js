// Location Information: stored province totals plus transient, viewport-driven Nearby results.
function locationMarkerSize(count, maximum) {
    return count == null ? 22 : Math.round(20 + 30 * Math.sqrt(Math.max(0, count) / Math.max(1, maximum)));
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

function locationCountryContextUrl() {
    return typeof SITE !== 'undefined' ? SITE.staticFile('data/iran-context.geojson') : '../data/iran-context.geojson';
}

function locationVectorStyle(style, countryContext) {
    if (style?.version !== 8 || !style.sources?.composite || !Array.isArray(style.layers)
        || !style.layers.some(layer => layer.id === 'state border' && layer.type === 'line')) {
        throw new Error('سبک نقشهٔ نشان در دسترس نیست. دوباره تلاش کنید.');
    }
    // Reuse the provider's own administrative geometry. Nearby discoveries and
    // local corrections supply our POIs; loading the built-in POI/traffic feeds
    // as well would duplicate markers and spend bandwidth on unused tiles.
    const sources = {...style.sources};
    delete sources.points_source; delete sources.traffic;
    // Province features start in Neshan's level-5 tiles. Request only the
    // Iran-bounded native tiles for overview borders; keep the basemap coarse.
    sources['locations-province-overview'] = {...sources.composite, minzoom: 5, maxzoom: 5, bounds: [43, 24, 64, 41]};
    sources['locations-province-borders'] = {type: 'geojson', data: {type: 'FeatureCollection', features: []}, tolerance: 0, maxzoom: 14};
    const layers = style.layers.filter(layer => !layer.source || sources[layer.source]).flatMap(layer => {
        if (layer.id !== 'state border') return [layer];
        const paint = {...layer.paint, 'line-color': '#72895E', 'line-opacity': .85,
            'line-width': ['interpolate', ['linear'], ['zoom'], 3, .8, 8, 1.4, 14, 1.8], 'line-dasharray': [4, 2]};
        const border = {id: 'state border', type: 'line', source: 'locations-province-borders', minzoom: 6, paint};
        // Keep native admin data loaded, but draw only its country-clipped lines.
        return [{...layer, id: 'locations-province-data-overview', source: 'locations-province-overview', minzoom: 3, maxzoom: 6,
            paint: {...layer.paint, 'line-opacity': 0}},
            {...layer, id: 'locations-province-data', minzoom: 6, paint: {...layer.paint, 'line-opacity': 0}},
            {...border, id: 'state border overview', minzoom: 3, maxzoom: 6}, border];
    });
    // Fade the surrounding map, including labels, with one GPU-rendered fill.
    // The national outline has no internal province edges; native Neshan
    // borders remain the only border layer. DOM markers and controls stay clear.
    sources['locations-country-context'] = {type: 'geojson',
        data: countryContext};
    layers.push({id: 'locations-country-context', type: 'fill', source: 'locations-country-context',
        paint: {'fill-color': '#e8f4fc', 'fill-opacity': .4}});
    return {...style, projection: {type: 'mercator'}, sources, layers};
}

function locationProvinceBorders(map, countryContext) {
    const url = typeof SITE !== 'undefined' ? SITE.staticFile('js/location-province-borders.worker.js') : '../js/location-province-borders.worker.js';
    const worker = new Worker(url), events = [];
    let frame = null, generation = 0, request = 0, busy = false, pending = false, disposed = false, applied = '';
    const paused = () => disposed || document.hidden || map.isMoving();
    const listen = (name, handler) => { map.on(name, handler); events.push([name, handler]); };
    worker.postMessage({rings: countryContext.geometry.coordinates.slice(1)});
    function schedule() {
        ++generation;
        if (paused()) return;
        if (frame == null) frame = requestAnimationFrame(refresh);
    }
    function refresh() {
        frame = null;
        if (paused()) return;
        if (busy) { pending = true; return; }
        const source = map.getZoom() < 6 ? 'locations-province-overview' : 'composite';
        if (!map.getSource(source) || !map.isSourceLoaded(source)) return;
        const geometries = map.querySourceFeatures(source, {sourceLayer: 'admin', filter: ['==', ['get', 'admin_level'], 4]})
            .map(feature => feature.geometry);
        const signature = JSON.stringify(geometries);
        if (signature === applied) return;
        const version = generation, id = ++request;
        busy = true; pending = false;
        worker.onmessage = ({data}) => {
            if (disposed || data.id !== id) return;
            busy = false;
            if (version === generation && !paused()) {
                applied = signature;
                map.getSource('locations-province-borders')?.setData(data.collection).catch(() => {});
            }
            if (pending || version !== generation) schedule();
        };
        worker.postMessage({id, geometries});
    }
    worker.onerror = () => {
        if (!disposed) map.fire('error', {error: new Error('Province border rendering failed')});
    };
    listen('sourcedata', event => {
        if (event.sourceDataType === 'content' && ['composite', 'locations-province-overview'].includes(event.sourceId)) schedule();
    });
    listen('movestart', () => { ++generation; });
    listen('moveend', schedule);
    listen('idle', schedule);
    return {dispose() {
        disposed = true; if (frame != null) cancelAnimationFrame(frame);
        worker.terminate(); events.forEach(([name, handler]) => map.off(name, handler));
    }};
}

function locationCircleGeometry(region) {
    if (!region) return {type: 'FeatureCollection', features: []};
    const rad = Math.PI / 180, latitude = region.latitude * rad, longitude = region.longitude * rad;
    const distance = region.radius / 6371000, ring = [];
    for (let i = 0; i < 72; ++i) {
        const angle = i * 2 * Math.PI / 72;
        const lat = Math.asin(Math.sin(latitude) * Math.cos(distance) + Math.cos(latitude) * Math.sin(distance) * Math.cos(angle));
        const lon = longitude + Math.atan2(Math.sin(angle) * Math.sin(distance) * Math.cos(latitude), Math.cos(distance) - Math.sin(latitude) * Math.sin(lat));
        ring.push([lon / rad, lat / rad]);
    }
    ring.push(ring[0]);
    return {type: 'FeatureCollection', features: [{type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [ring]}}]};
}

function locationBasemapContinuity(map, {onFailure, onRecovery, isPaused}) {
    const failed = new Map(), attempts = new Map();
    let timer = null, fatal = false, retryAt = 0;
    const tileId = event => event.coord?.canonical || event.tile?.tileID?.canonical;
    const isBasemap = source => source === 'composite' || source === 'locations-province-overview';
    const tileKey = tile => `${tile.sourceId}/${tile.z}/${tile.x}/${tile.y}`;
    function current(tile) {
        if (tile.sourceId === 'locations-province-overview' && map.getZoom() >= 6) return false;
        const source = map.getSource(tile.sourceId);
        if (!source) return false;
        const target = Math.min(Math.max(source.minzoom || 0, Math.floor(map.getZoom())), source.maxzoom);
        // A missing native level may currently depend on an ancestor. Keep
        // those retries spatially bounded, just like the renderer's fallback.
        if (tile.z > target || tile.z < Math.max(source.minzoom || 0, target - 5)) return false;
        const span = 2 ** tile.z, west = tile.x / span * 360 - 180, east = (tile.x + 1) / span * 360 - 180;
        const latitude = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / span))) * 180 / Math.PI;
        const bounds = map.getBounds(), ne = bounds.getNorthEast(), sw = bounds.getSouthWest();
        return east >= sw.lng && west <= ne.lng && latitude(tile.y) >= sw.lat && latitude(tile.y + 1) <= ne.lat;
    }
    function pause() { clearTimeout(timer); timer = null; }
    function recovered() {
        if (!failed.size && !fatal) { pause(); onRecovery(); }
    }
    function schedule() {
        if (timer != null || fatal || isPaused()) return;
        for (const [key, tile] of failed) if (!current(tile)) { failed.delete(key); attempts.delete(key); }
        if (!failed.size) { recovered(); return; }
        const pending = [...failed].filter(([key]) => (attempts.get(key) || 0) < 2);
        if (!pending.length) { onFailure(false); return; }
        const delay = Math.max(pending.some(([key]) => attempts.has(key)) ? 1500 : 500, retryAt - Date.now());
        timer = setTimeout(() => {
            timer = null;
            if (isPaused()) return;
            const batches = new Map();
            for (const [key, tile] of failed) {
                if (!current(tile)) { failed.delete(key); attempts.delete(key); continue; }
                const count = attempts.get(key) || 0;
                if (count < 2) {
                    attempts.set(key, count + 1);
                    if (!batches.has(tile.sourceId)) batches.set(tile.sourceId, []);
                    batches.get(tile.sourceId).push({z: tile.z, x: tile.x, y: tile.y});
                }
            }
            if (batches.size) for (const [sourceId, tiles] of batches) map.refreshTiles(sourceId, tiles);
            else recovered();
        }, delay);
    }
    function error(event = {}) {
        const problem = event.error || {}, status = Number(problem.status || /^Tile request failed:\s*(\d+)/.exec(problem.message || '')?.[1] || 0);
        if (problem.name === 'AbortError') return;
        const canonical = tileId(event), tile = canonical && {...canonical, sourceId: event.sourceId};
        if (isBasemap(event.sourceId) && status === 204) {
            if (tile) { failed.delete(tileKey(tile)); attempts.delete(tileKey(tile)); }
            map.triggerRepaint(); recovered(); return;
        }
        if (isBasemap(event.sourceId) && tile && (!status || status === 408 || status === 429 || status >= 500)) {
            if (status === 429) {
                const seconds = Number(problem.retryAfter), date = Date.parse(problem.retryAfter);
                const delay = seconds > 0 ? seconds * 1000 : Number.isFinite(date) ? Math.max(1000, date - Date.now()) : 5000;
                retryAt = Math.max(retryAt, Date.now() + delay); pause();
            }
            failed.set(tileKey(tile), tile);
            schedule(); return;
        }
        fatal = true; pause(); onFailure(true);
    }
    function data(event) {
        if (!isBasemap(event.sourceId)) return;
        const canonical = tileId(event), tile = canonical && {...canonical, sourceId: event.sourceId};
        if (!tile) return;
        failed.delete(tileKey(tile)); attempts.delete(tileKey(tile));
        const source = map.getSource(event.sourceId);
        if (source && tile.z === Math.min(Math.max(source.minzoom || 0, Math.floor(map.getZoom())), source.maxzoom)) {
            for (const [key, parent] of failed) if (parent.sourceId === event.sourceId && parent.z < tile.z) { failed.delete(key); attempts.delete(key); }
        }
        recovered();
    }
    map.on('error', error); map.on('sourcedata', data);
    return {
        pause, resume: schedule,
        retry() { attempts.clear(); schedule(); },
        dispose() { pause(); failed.clear(); attempts.clear(); map.off('error', error); map.off('sourcedata', data); }
    };
}

(function () {
    const state = {map: null, categories: [], selected: null, summary: [], counts: null,
        detailed: false, circleKey: '', config: null, store: null, timer: null, frame: null,
        rendered: new Map(), countsCache: new Map(), renderGeneration: 0, categoryGeneration: 0,
        countController: null, inflight: new Set(), nextAllowed: 0, queue: [], moving: false, viewportFrame: null,
        readyAt: 0, candidates: new Map(), failures: new Map(), deferrals: new Map(),
        region: null, viewKey: '', viewCredits: 0, visibleCount: 0, manualCount: 0, initialized: false, editor: null,
        mapFailed: false, mapMessage: '', basemap: null, provinceBorders: null, styleReady: false, resizeObserver: null};
    let sdk;
    const number = new Intl.NumberFormat('fa-IR');
    const element = id => document.getElementById(id);
    const api = path => `${window.API_BASE_URL || ''}${path}`;
    const compact = () => !!window.matchMedia?.('(max-width: 767px)').matches;
    const overviewZoom = () => compact() ? 3 : 4;
    const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    const setStatus = message => {
        const status = element('locations-status');
        if (status.textContent !== message) status.textContent = message;
    };
    function showError(message) {
        element('locations-error-text').textContent = message;
        element('locations-error').hidden = false;
        if (compact() && (!state.initialized || state.mapFailed)) setPickerOpen(false);
    }
    function clearError(force = false) {
        if (state.mapMessage && !force) { showError(state.mapMessage); return; }
        element('locations-error').hidden = true;
    }
    function focusMap(latitude, longitude, zoom) {
        state.map.easeTo({center: [longitude, latitude], zoom, duration: reducedMotion() ? 0 : 450});
    }
    function clearSummary() {
        state.summary.forEach(marker => marker.remove()); state.summary = [];
    }
    function setDetailed(detailed) {
        if (state.detailed === detailed) return;
        state.detailed = detailed;
        for (const marker of state.summary) detailed ? marker.remove() : marker.addTo(state.map);
        for (const {marker} of state.rendered.values()) detailed ? marker.addTo(state.map) : marker.remove();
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
        for (const {marker} of state.rendered.values()) marker.remove();
        state.rendered.clear(); state.visibleCount = 0;
    }
    document.addEventListener('bina-access-denied',event=>{
        if(event.detail.page_key!=='locations')return;
        cancelViewport();cancelLive();clearLive();clearSummary();state.countController?.abort();
        ++state.categoryGeneration;
        for(const token of state.inflight)token.controller.abort();
        state.inflight.clear();
        state.countsCache.clear();state.candidates.clear();
        state.store?.points.clear();state.store?.cells.clear();state.store?.matchBuckets.clear();
        state.counts=null;state.selected=null;state.region=null;state.manualCount=0;
        state.editor?.clear?.();updateCircle();
    });
    function viewBounds(padding = 0) {
        const bounds = state.map.getBounds(), ne = bounds.getNorthEast(), sw = bounds.getSouthWest();
        const height = ne.lat - sw.lat, width = ne.lng - sw.lng;
        return {south: sw.lat - height * padding, north: ne.lat + height * padding,
            west: sw.lng - width * padding, east: ne.lng + width * padding};
    }
    function protectVisiblePoints() {
        // Bounds are identical for every point in this pass. Reading
        // them per record adds thousands of map projections on a loaded view.
        const bounds = viewBounds(.12), category = state.selected?.category;
        return point => point.category === category && LocationDiscovery.inside(point.place, bounds);
    }
    function updateCircle() {
        if (!state.styleReady) return;
        const region = state.map.getZoom() >= state.config.min_zoom ? state.region : null;
        const key = JSON.stringify(region && [region.latitude, region.longitude, region.radius]);
        if (!state.map.getSource('locations-search-area')) {
            if (!region) return;
            state.map.addSource('locations-search-area', {type: 'geojson', data: locationCircleGeometry(null)});
            state.map.addLayer({id: 'locations-search-fill', type: 'fill', source: 'locations-search-area',
                paint: {'fill-color': '#425C39', 'fill-opacity': .02}});
            state.map.addLayer({id: 'locations-search-outline', type: 'line', source: 'locations-search-area',
                paint: {'line-color': '#425C39', 'line-width': 1.5, 'line-dasharray': [3, 3]}});
        } else if (state.circleKey === key) return;
        state.circleKey = key;
        state.map.getSource('locations-search-area').setData(locationCircleGeometry(region)).catch(() => {});
    }
    function memoryStatus() {
        if (state.map && state.map.getZoom() < state.config.min_zoom) { setStatus('آمار استانی'); return; }
        if (!state.region) { setStatus('محدودهٔ ایران را انتخاب کنید.'); return; }
        const loading = state.queue.length || [...state.inflight].some(token => currentCell(token.cell));
        setStatus(`${number.format(state.visibleCount + state.manualCount)} مکان${loading ? ' · در حال جستجو…' : ''}`);
    }
    function placeMarker(place,recordKey) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'locations-map-marker';
        button.title = place.name; button.setAttribute('aria-label', place.name);
        const icon = document.createElement('img'); icon.src = state.selected.icon_url; icon.alt = ''; icon.width = icon.height = 24;
        icon.className = 'locations-live-icon' + (place.tag ? ' locations-manual-icon' : ''); button.append(icon);
        const marker = new sdk.Marker({element: button, anchor: 'center'}).setLngLat([place.longitude, place.latitude]);
        button.addEventListener('click', () => state.editor?.inspect?.(place,marker,recordKey));
        return marker;
    }
    function groupMarker(group) {
        if (group.items.length === 1) return placeMarker(group.items[0].place,group.items[0].key);
        const node = document.createElement('div'); node.className = 'locations-cluster';
        const icon = document.createElement('img'); icon.src = state.selected.icon_url; icon.alt = '';
        const count = document.createElement('strong'); count.textContent = number.format(group.items.length);
        group.countLabel = count;
        node.append(icon, count);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'locations-map-marker locations-cluster-marker';
        button.title = `${count.textContent} مکان یافت‌شده`; button.setAttribute('aria-label', button.title); button.append(node);
        const marker = new sdk.Marker({element: button, anchor: 'center'}).setLngLat([group.longitude, group.latitude]);
        button.addEventListener('click', () => {
                const latitudes = group.items.map(item => item.place.latitude), longitudes = group.items.map(item => item.place.longitude);
                const south = Math.min(...latitudes), north = Math.max(...latitudes), west = Math.min(...longitudes), east = Math.max(...longitudes);
                if (south === north && west === east) focusMap(south, west, Math.min(19, state.map.getZoom() + 2));
                else state.map.fitBounds([[west, south], [east, north]], {padding: 40, maxZoom: Math.min(19, state.map.getZoom() + 3), duration: reducedMotion() ? 0 : 450});
            });
        return marker;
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
                    old.marker.setLngLat([group.longitude, group.latitude]);
                    const title = `${old.group.countLabel.textContent} مکان یافت‌شده`;
                    const icon = old.marker.getElement(); icon.title = title; icon.setAttribute('aria-label', title);
                    old.signature = group.signature;
                } else {
                    const marker = groupMarker(group).addTo(state.map);
                    if (old) old.marker.remove();
                    state.rendered.set(group.key, {marker, signature: group.signature, group});
                }
                ++drawn;
                if (now() - started >= 6) break;
            }
            while (offset === pending.length && removed < obsolete.length && drawn < limit && now() - started < 6) {
                const [key, entry] = obsolete[removed++];
                entry.marker.remove(); state.rendered.delete(key); ++drawn;
            }
            if (offset < pending.length || removed < obsolete.length) state.frame = requestAnimationFrame(drawBatch);
        }
        // Keep current markers until the replacement scene has been drawn.
        state.frame = requestAnimationFrame(drawBatch);
        memoryStatus();
        if (refreshOverlay && state.editor) state.editor.schedule(state.selected);
    }
    async function readResponse(response) {
        await window.BinaAccess?.handleResponse(response);
        if (response.status === 401) {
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
        toggle.setAttribute('aria-label', open ? 'بستن جستجو' : 'جستجوی نوع مکان');
        element('locations-sidebar').classList.toggle('is-search-open', open);
        if (open) search.focus();
        else { search.blur(); search.value = ''; renderCategories(); }
    }
    function setPickerOpen(open) {
        const handle = element('picker-handle');
        if (!open && element('locations-search-toggle').getAttribute('aria-expanded') === 'true') setSearchOpen(false);
        element('locations-picker').classList.toggle('is-collapsed', !open);
        handle.setAttribute('aria-expanded', String(open));
        handle.setAttribute('aria-label', open ? 'بستن فهرست مکان‌ها' : element('picker-selection').textContent);
    }
    function setupPicker() {
        const handle = element('picker-handle'), sheet = element('locations-picker');
        const expanded = () => handle.getAttribute('aria-expanded') === 'true';
        let drag, moved = false;
        handle.addEventListener('click', event => {
            if (!moved || !event.detail) setPickerOpen(!expanded());
            moved = false;
        });
        handle.addEventListener('pointerdown', event => {
            if (!event.isPrimary || event.button !== 0) return;
            moved = false;
            const travel = sheet.offsetHeight - parseFloat(getComputedStyle(sheet).getPropertyValue('--dock'));
            drag = {y:event.clientY, start:expanded()?0:travel, travel, id:event.pointerId};
            handle.setPointerCapture(event.pointerId);
        });
        handle.addEventListener('pointermove', event => {
            if (!drag || drag.id !== event.pointerId) return;
            const dy = event.clientY - drag.y;
            if (!moved && Math.abs(dy)<5) return;
            moved = true;
            sheet.classList.add('is-dragging');
            sheet.style.transform = 'translateY('+Math.max(0,Math.min(drag.travel,drag.start+dy))+'px)';
        });
        function release(event) {
            if (!drag || drag.id !== event.pointerId) return;
            const dy = event.clientY - drag.y;
            sheet.classList.remove('is-dragging');
            sheet.style.transform = '';
            if (event.type === 'pointerup' && Math.abs(dy)>36) {
                moved = true;
                setPickerOpen(dy<0);
            }
            drag = null;
        }
        handle.addEventListener('pointerup', release);
        handle.addEventListener('pointercancel', release);
        sheet.addEventListener('keydown', event => {
            if (!compact() || event.key !== 'Escape') return;
            const toggle = element('locations-search-toggle');
            if (toggle.getAttribute('aria-expanded') === 'true') {
                setSearchOpen(false);
                toggle.focus();
            } else {
                setPickerOpen(false);
                handle.focus();
            }
        });
        window.matchMedia('(max-width: 767px)').addEventListener?.('change', () => {
            setSearchOpen(false);
            setPickerOpen(!state.selected);
        });
    }
    function renderCategories() {
        const root = element('location-categories');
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
            button.addEventListener('click', () => {
                selectCategory(category);
                if (compact()) {
                    setPickerOpen(false);
                    element('picker-handle').focus({preventScroll:true});
                }
            });
            root.append(button);
        }
        if (!root.childElementCount) {
            const message = document.createElement('p');
            message.textContent = state.categories.length ? 'نوع مکانی با این نام پیدا نشد.' : 'هنوز نوع مکانی برای نمایش منتشر نشده است.';
            root.append(message);
        }
        root.scrollTop = 0;
    }
    function renderSummary(payload) {
        clearSummary();
        const maximum = Math.max(1, ...payload.provinces.map(province => province.count || 0));
        for (const province of payload.provinces) {
            const scale = compact() ? .75 : 1;
            const size = Math.round(locationMarkerSize(province.count, maximum) * scale);
            const node = document.createElement('div');
            node.className = 'locations-map-marker locations-summary-marker' + (province.count == null ? ' is-unknown' : '');
            node.setAttribute('role', 'button'); node.setAttribute('tabindex', '0');
            const icon = document.createElement('img');
            icon.src = state.selected.icon_url; icon.alt = ''; icon.width = size; icon.height = size;
            const name = document.createElement('small'); name.textContent = province.province;
            node.append(icon);
            if (province.count != null) {
                const count = document.createElement('strong'); count.textContent = number.format(province.count);
                node.append(count);
            }
            node.append(name);
            node.title = province.count == null ? province.province : `${province.province}؛ ${number.format(province.count)}`;
            node.setAttribute('aria-label', node.title);
            const focus = () => focusMap(province.latitude, province.longitude, state.config.min_zoom);
            node.addEventListener('click', focus);
            node.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); focus(); } });
            const marker = new sdk.Marker({element: node, anchor: 'top', offset: [0, -size / 2]}).setLngLat([province.longitude, province.latitude]);
            if (!state.detailed) marker.addTo(state.map);
            state.summary.push(marker);
        }
    }
    async function selectCategory(category, fresh = false) {
        if (!fresh && state.selected?.category === category.category && state.counts) { scheduleViewport(); return; }
        const generation = ++state.categoryGeneration;
        cancelLive(); clearLive(); clearError();
        if (state.countController) state.countController.abort();
        state.countController = new AbortController();
        state.selected = category; state.counts = null;
        clearSummary();
        if (compact() && element('locations-search-toggle').getAttribute('aria-expanded') === 'true') setSearchOpen(false);
        else syncCategorySelection();
        element('locations-current-category').textContent = category.title;
        element('picker-selection').textContent = category.title;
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
        state.basemap?.resume();
        if (!state.map || !state.selected || document.hidden) return;
        const zoom = state.map.getZoom(), detailed = zoom >= state.config.min_zoom;
        setDetailed(detailed);
        if (!detailed) {
            state.region = null; state.candidates.clear();
            if (state.editor) state.editor.schedule(state.selected);
            updateCircle(); setStatus('آمار استانی'); return;
        }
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
        const previousView = state.map && {center: state.map.getCenter(), zoom: state.map.getZoom()};
        const previousCategory = state.selected?.category;
        try {
            if (state.map) {
                cancelViewport(); cancelLive(); clearLive(); clearSummary();
                state.countController?.abort(); ++state.categoryGeneration;
                for (const token of state.inflight) { token.controller.abort(); state.store.abandon(token.cell); }
                state.inflight.clear(); state.editor?.cancelPending?.();
                state.basemap?.dispose(); state.basemap = null;
                state.provinceBorders?.dispose(); state.provinceBorders = null;
                state.resizeObserver?.disconnect(); state.map.remove(); state.map = null;
            }
            sdk = window.maplibregl?.default || window.maplibregl;
            if (!sdk || typeof window.DecompressionStream !== 'function') throw new Error('نمایش نقشهٔ برداری در این مرورگر پشتیبانی نمی‌شود. مرورگر را به‌روز کنید.');
            const [configResponse, initResponse, styleResponse, countryResponse] = await Promise.all([
                fetch(api('/api/maps/config?engine=vector'), {credentials: 'include', cache: 'no-store'}),
                fetch(api('/api/poi-explore/init'), {credentials: 'include', cache: 'no-store'}),
                fetch('https://static.neshan.org/sdk/maplibre/styles/light.json', {credentials: 'omit', signal: AbortSignal.timeout(15000)}),
                fetch(locationCountryContextUrl(), {credentials: 'omit', signal: AbortSignal.timeout(15000)})]);
            if (!styleResponse.ok) throw new Error('بارگذاری نقشهٔ نشان انجام نشد. دوباره تلاش کنید.');
            const [mapConfig, init, style] = await Promise.all([readResponse(configResponse), readResponse(initResponse), styleResponse.json()]);
            if (!countryResponse.ok) throw new Error('بارگذاری محدودهٔ ایران انجام نشد. دوباره تلاش کنید.');
            const countryContext = await countryResponse.json();
            state.config = init.live;
            state.categories = init.categories.map(category => ({...category, icon_url: locationCategoryIcon(category)}));
            state.store ||= new LocationDiscovery.Store(init.live.discovery);
            state.detailed = false; state.circleKey = ''; state.mapFailed = false; state.mapMessage = ''; state.styleReady = false;
            state.selected = null; state.counts = null; state.region = null; state.candidates.clear(); state.viewKey = '';
            sdk.setWorkerCount(compact() ? 2 : 3);
            element('locations-map').replaceChildren();
            state.map = new sdk.Map({container: 'locations-map', apiKey: mapConfig.key, style: locationVectorStyle(style, countryContext),
                center: previousView ? [previousView.center.lng, previousView.center.lat] : [53.5, 32],
                zoom: previousView?.zoom ?? overviewZoom(), minZoom: 3, maxZoom: 19,
                maxPitch: 0, dragRotate: false, pitchWithRotate: false, touchPitch: false,
                // Progressively refine loaded parent geometry instead of
                // canceling it mid-zoom. Reuse native detail at close zooms.
                cancelPendingTileRequestsWhileZooming: false, zoomLevelsToOverscale: undefined,
                maxTileCacheZoomLevels: 6, trackResize: false,
                pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
                locale: {'NavigationControl.ZoomIn': 'بزرگ‌نمایی', 'NavigationControl.ZoomOut': 'کوچک‌نمایی', 'Map.Title': 'نقشهٔ اطلاعات مکانی'},
                logoPosition: 'bottom-left', copyRightPosition: 'bottom-right'});
            state.map.touchZoomRotate.disableRotation();
            state.map.addControl(new sdk.NavigationControl({showCompass: false}), 'top-left');
            state.provinceBorders = locationProvinceBorders(state.map, countryContext);
            state.map.on('style.load', () => { state.styleReady = true; state.circleKey = ''; updateCircle(); });
            state.basemap = locationBasemapContinuity(state.map, {
                isPaused: () => state.moving || document.hidden,
                onFailure(fatal) {
                    state.mapFailed = fatal;
                    state.mapMessage = 'دریافت نقشهٔ نشان انجام نشد. اتصال و دسترسی سرویس نقشه را بررسی کنید.';
                    showError(state.mapMessage);
                },
                onRecovery() {
                    const message = state.mapMessage; state.mapMessage = '';
                    if (message && element('locations-error-text').textContent === message) clearError();
                }
            });
            if (state.editor) state.editor.setMap(state.map, state.categories);
            else if (typeof LocationEditor === 'function') state.editor = LocationEditor({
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
            state.map.on('movestart', () => { state.moving = true; state.basemap?.pause(); cancelViewport(); cancelLive(); state.editor?.cancelPending?.(); });
            state.map.on('moveend', queueViewport);
            state.map.on('zoomend', queueViewport);
            state.map.on('resize', queueViewport);
            if (typeof ResizeObserver !== 'undefined') {
                let width = element('locations-map').clientWidth, height = element('locations-map').clientHeight;
                state.resizeObserver = new ResizeObserver(entries => {
                    const box = entries[0].contentRect;
                    if (Math.round(box.width) === width && Math.round(box.height) === height) return;
                    width = Math.round(box.width); height = Math.round(box.height);
                    state.map.resize();
                });
                state.resizeObserver.observe(element('locations-map'));
            }
            renderCategories();
            setStatus(state.categories.length ? 'نوع مکان را انتخاب کنید.' : 'نوع مکانی موجود نیست.');
            clearError();
            const category = state.categories.find(item => item.category === previousCategory);
            if (category) selectCategory(category);
            const linkedVenue=new URLSearchParams(window.location.search||'').get('venue');
            if(linkedVenue && /^[a-f0-9-]{36}$/i.test(linkedVenue)) state.editor?.open?.(linkedVenue);
            const relocateVenue=new URLSearchParams(window.location.search||'').get('relocate');
            if(relocateVenue && /^[a-f0-9-]{36}$/i.test(relocateVenue)) state.editor?.relocate?.(relocateVenue);
            else if(new URLSearchParams(window.location.search||'').get('resume')==='registration') state.editor?.resume?.();
        } catch (error) {
            state.initialized = false;
            showError(sdk?.GPUInitializationError && error instanceof sdk.GPUInitializationError
                ? 'نمایش نقشهٔ برداری در این دستگاه پشتیبانی نمی‌شود. مرورگر را به‌روز کنید.' : error.message);
            setStatus('راه‌اندازی اطلاعات مکانی انجام نشد.');
        }
    }
    function start() {
        setupPicker();
        element('location-category-search').addEventListener('input', renderCategories);
        const searchToggle = element('locations-search-toggle');
        searchToggle.addEventListener('click', () => {
            setSearchOpen(searchToggle.getAttribute('aria-expanded') !== 'true');
        });
        element('locations-home').addEventListener('click', () => {
            if (compact()) setPickerOpen(false);
            if (state.map) focusMap(32, 53.5, overviewZoom());
        });
        element('locations-retry').addEventListener('click', () => {
            clearError(true);
            state.viewKey = '';
            if (!state.map || !state.initialized || state.mapFailed) { state.initialized = false; initialize(); }
            else {
                state.basemap?.retry();
                if (state.selected && !state.counts) selectCategory(state.selected);
                else scheduleViewport();
            }
        });
        element('locations-geolocate').addEventListener('click', () => {
            if (compact()) setPickerOpen(false);
            if (!navigator.geolocation || !state.map) { showError('موقعیت‌یابی در این مرورگر در دسترس نیست.'); return; }
            navigator.geolocation.getCurrentPosition(position => {
                const {latitude, longitude} = position.coords;
                if (latitude < 24 || latitude > 41 || longitude < 43 || longitude > 64) { showError('موقعیت شما خارج از محدودهٔ ایران است.'); return; }
                focusMap(latitude, longitude, 15);
            }, () => showError('دسترسی به موقعیت فراهم نشد؛ نقشه را به محل مورد نظر ببرید.'), {timeout: 7000, maximumAge: 0});
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) { state.basemap?.pause(); cancelViewport(); cancelLive(); state.editor?.cancelPending?.(); }
            else { state.viewKey = ''; scheduleViewport(); }
        });
        window.addEventListener('pagehide', () => {
            state.basemap?.pause();
            cancelViewport(); cancelLive();
            for (const token of state.inflight) { token.controller.abort(); state.store.abandon(token.cell); }
            state.inflight.clear();
        });
        window.addEventListener('pageshow', () => { if (state.map) { state.map.resize(); state.viewKey = ''; scheduleViewport(); } });
        if (typeof window.binaWhenAuthReady === 'function') window.binaWhenAuthReady(ok => { if (ok) initialize(); });
        else initialize();
    }
    onReady(start);
})();
