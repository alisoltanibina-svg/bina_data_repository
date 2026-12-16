// File: index.js
// Purpose: Main front-end controller for the interactive map dashboard.
//   Handles UI initialization, map rendering, topic/topic-color management, caching of map scores,
//   lazy-loading of background images, and responsive behavior for charts and map layers.
// Notes: All inline comments in this project were standardized to clear English. UI labels and text
//   remain in Persian and are intentionally left unchanged. This header was added to improve
//   maintainability and readability.

function curtainScroller() {
    const curtain = document.getElementById('entry-view-curtain');
    return (curtain && curtain.querySelector('.entry-scroll')) || curtain;
}

function isMobileAtlasCovered() {
    return window.matchMedia('(max-width: 767px)').matches
        && !!document.getElementById('entry-view-curtain')
        && (!document.documentElement.classList.contains('atlas-view') || document.documentElement.classList.contains('curtain-auth'));
}

function deferMobileCurtainMapSync() {
    return !!(window.atlasCurtainMotion && window.atlasCurtainMotion.deferMapSync());
}

function syncVisualViewportHeight() {
    if (window.atlasCurtainMotion && window.atlasCurtainMotion.isMoving()) return;
    const ae = document.activeElement;
    if (ae && ae.matches && ae.matches('input, textarea, select') && !document.documentElement.classList.contains('curtain-auth')) return;
    const vp = window.visualViewport;
    const h = Math.round((vp && vp.height) || window.innerHeight || 0);
    if (h > 0 && document.documentElement.style.getPropertyValue('--vvh') !== h + 'px') document.documentElement.style.setProperty('--vvh', h + 'px');
}

function initCurtainBannerOffset() {
    const curtain = document.getElementById('entry-view-curtain');
    const banner = document.getElementById('top-banner');
    if (!curtain || !banner) return;
    const sync = () => {
        if (window.atlasCurtainMotion && window.atlasCurtainMotion.isMoving()) return;
        // Read dimensions together before writing styles to avoid repeated forced layout.
        const bannerH = `${Math.round(banner.getBoundingClientRect().bottom)}px`;
        syncVisualViewportHeight();
        if (curtain.style.getPropertyValue('--curtain-banner-h') !== bannerH) curtain.style.setProperty('--curtain-banner-h', bannerH);
    };
    let frame = 0;
    const requestSync = () => {
        if (!isCompactMap()) { sync(); return; }
        if (frame) return;
        frame = requestAnimationFrame(() => { frame = 0; sync(); });
    };
    sync();
    if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(requestSync);
        ro.observe(banner);
    } else {
        window.addEventListener('resize', requestSync);
    }
    window.addEventListener('resize', requestSync);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', requestSync);
    window.addEventListener('atlascurtainsettled', requestSync);
}

function initCurtainReveal() {
    const root = curtainScroller();
    if (!root) return;
    const items = root.querySelectorAll('.entry-reveal');
    if (!items.length) return;
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('is-inview');
                entry.target.classList.remove('is-leave');
            } else {
                entry.target.classList.remove('is-inview');
                entry.target.classList.add('is-leave');
            }
        });
    }, { root, threshold: 0.2, rootMargin: '0px 0px -6% 0px' });
    items.forEach(el => observer.observe(el));
}

function isCompactMap() {
    return window.matchMedia('(max-width: 1023px)').matches;
}

let atlasChartKind = 'rank';

function setAtlasChartKind(kind) {
    atlasChartKind = kind === 'trend' ? 'trend' : 'rank';
    document.body.classList.toggle('map-sheet-charts-trend', isCompactMap() && atlasChartKind === 'trend');
    document.body.classList.toggle('map-sheet-charts-rank', isCompactMap() && atlasChartKind === 'rank');
    document.querySelectorAll('#atlas-chart-switch .atlas-chart-switch-btn').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.atlasChart === atlasChartKind);
        btn.setAttribute('aria-pressed', String(btn.dataset.atlasChart === atlasChartKind));
    });
    requestAnimationFrame(() => {
        if (deferMobileCurtainMapSync()) return;
        try { if (typeof rankingBarChart !== 'undefined' && rankingBarChart && rankingBarChart.resize) rankingBarChart.resize(); } catch (e) {}
        try { if (typeof trendChartInstance !== 'undefined' && trendChartInstance && trendChartInstance.resize) trendChartInstance.resize(); } catch (e) {}
    });
}

function setMapSheet(sheet) {
    const allowed = ['map', 'details', 'topics', 'charts'];
    if (!allowed.includes(sheet)) sheet = 'map';
    document.body.classList.remove('map-sheet-map', 'map-sheet-details', 'map-sheet-topics', 'map-sheet-charts', 'map-sheet-charts-trend', 'map-sheet-charts-rank');
    if (!isCompactMap()) {
        return;
    }
    if (sheet !== 'map') map?.stop();
    document.body.classList.add('map-sheet-' + sheet);
    document.querySelectorAll('#map-panel-dock .map-dock-btn').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.sheet === sheet);
        btn.setAttribute('aria-pressed',String(btn.dataset.sheet === sheet));
    });
    const topCard = document.querySelector('.right-card-top');
    const bottomCard = document.querySelector('.right-card-bottom');
    if (topCard) topCard.style.removeProperty('display');
    if (bottomCard) bottomCard.style.removeProperty('display');
    setAtlasChartKind(atlasChartKind);
    requestAnimationFrame(() => {
        if (deferMobileCurtainMapSync()) return;
        if (sheet === 'map') {
            try { if (map && typeof map.invalidateSize === 'function') map.invalidateSize(true); } catch (e) {}
            try { refitMapView({ animate: false }); } catch (e) {}
        }
        if (sheet === 'charts' && selectedProvince) {
            // Mobile Safari can keep a zero-sized canvas when Chart.js first
            // renders inside the hidden card. Recreate it after the chart
            // sheet has completed layout, just as a topic change already does.
            requestAnimationFrame(() => {
                if (document.body.classList.contains('map-sheet-charts') && selectedProvince) {
                    updateRightPanel(selectedProvince);
                }
            });
            return;
        }
        try { if (typeof rankingBarChart !== 'undefined' && rankingBarChart && rankingBarChart.resize) rankingBarChart.resize(); } catch (e) {}
        try { if (typeof trendChartInstance !== 'undefined' && trendChartInstance && trendChartInstance.resize) trendChartInstance.resize(); } catch (e) {}
    });
}

function mapOverlayPadding() {
    const mapEl = document.getElementById('map');
    if (!mapEl) return { paddingTopLeft: [20, 80], paddingBottomRight: [20, 160] };
    const mapRect = mapEl.getBoundingClientRect();

    const inset = (el, side) => {
        if (!el || el.hidden) return 0;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return 0;
        const box = el.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) return 0;
        const overlaps = !(box.right < mapRect.left || box.left > mapRect.right || box.bottom < mapRect.top || box.top > mapRect.bottom);
        if (!overlaps) return 0;
        if (side === 'top') return Math.max(0, box.bottom - mapRect.top);
        if (side === 'bottom') return Math.max(0, mapRect.bottom - box.top);
        if (side === 'left') return Math.max(0, box.right - mapRect.left);
        if (side === 'right') return Math.max(0, mapRect.right - box.left);
        return 0;
    };

    let top = inset(document.getElementById('top-banner'), 'top');
    let bottom = inset(document.getElementById('bottom-panel'), 'bottom');
    let left = 0;
    let right = 0;

    if (isCompactMap()) {
        top = 0;
        bottom = 0;
    } else {
        bottom = Math.max(bottom, inset(document.getElementById('map-legend'), 'bottom'));
        left = inset(document.getElementById('left-popup-panel'), 'left');
        const rp = document.getElementById('right-panel');
        if (rp && rp.classList.contains('show-panel')) right = Math.max(right, inset(rp, 'right'));
    }

    const maxX = Math.max(24, mapRect.width * 0.4);
    const maxY = Math.max(24, mapRect.height * 0.4);
    top = Math.min(Math.round(top + 8), maxY);
    bottom = Math.min(Math.round(bottom + 8), maxY);
    left = Math.min(Math.round(left + 8), maxX);
    right = Math.min(Math.round(right + 8), maxX);

    return {
        paddingTopLeft: [left, top],
        paddingBottomRight: [right, bottom]
    };
}

function iranLayerBounds() {
    if (geojsonLayer && typeof geojsonLayer.getBounds === 'function') {
        const bounds = geojsonLayer.getBounds();
        if (bounds && bounds.isValid && bounds.isValid()) return bounds;
    }
    return L.latLngBounds([[25.05, 44.05], [39.78, 63.33]]);
}

function selectedProvinceBounds() {
    if (!selectedProvince || !geojsonLayer) return null;
    let found = null;
    geojsonLayer.eachLayer(layer => {
        if (found) return;
        if (layer.feature && layer.feature.properties.ProvincNam === selectedProvince) {
            found = layer.getBounds();
        }
    });
    return found && found.isValid() ? found : null;
}

const MAP_HOME_CENTER = [31.4279, 55.6880];
// Neshan dreamy tiles are available from zoom 4 (SDK sourceOptions.minZoom).
const MAP_MIN_ZOOM = 4;
const MAP_HOME_ZOOM = 4.8;
const MAP_MAX_ZOOM = 5.2;
const MAP_WORLD_BOUNDS = [[-85, -180], [85, 180]];

function worldMinZoom() {
    const width = (map && map.getSize && map.getSize().x) || (document.getElementById('map') && document.getElementById('map').clientWidth) || 1200;
    return Math.min(MAP_MAX_ZOOM, Math.max(MAP_MIN_ZOOM, Math.ceil(Math.log2(Math.max(width, 256) / 256))));
}

function lockSingleWorld() {
    if (!map) return;
    const minZ = worldMinZoom();
    map.setMinZoom(minZ);
    if (map.getZoom() < minZ) map.setZoom(minZ, { animate: false });
}

function mapContainerHasSize() {
    if (!map) return false;
    const el = map.getContainer();
    return !!(el && el.clientWidth > 2 && el.clientHeight > 2);
}

function syncMapToContainer({ animate = false } = {}) {
    if (deferMobileCurtainMapSync()) return true;
    if (!map || !mapContainerHasSize()) return false;
    map.invalidateSize({ animate: false, pan: false });
    lockSingleWorld();
    refitMapView({ animate });
    return true;
}

function scheduleMapSync({ animate = false } = {}) {
    if (deferMobileCurtainMapSync()) return;
    let tries = 24;
    const tick = () => {
        if (syncMapToContainer({ animate })) return;
        if (--tries <= 0) return;
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

function showIranView({ animate = false } = {}) {
    if (map) fitMapTo(iranLayerBounds(), { animate, maxZoom: MAP_HOME_ZOOM, duration: 1.2 });
}

function fitMapTo(bounds, { animate = false, maxZoom = MAP_MAX_ZOOM, duration = 1.6 } = {}) {
    if (!mapContainerHasSize() || !bounds) return;
    const opts = { ...mapOverlayPadding(), maxZoom: Math.min(maxZoom, MAP_MAX_ZOOM) };
    if (animate) map.flyToBounds(bounds, { ...opts, duration });
    else map.fitBounds(bounds, opts);
}

function refitMapView({ animate = false } = {}) {
    if (deferMobileCurtainMapSync()) return;
    if (!map) return;
    const province = selectedProvinceBounds();
    if (province) {
        fitMapTo(province, { animate, maxZoom: MAP_MAX_ZOOM });
        return;
    }
    showIranView({ animate });
}

function bindMapPanelDock() {
    const dock = document.getElementById('map-panel-dock');
    if (!dock || dock.dataset.bound) return;
    dock.dataset.bound = '1';
    dock.addEventListener('click', (event) => {
        const btn = event.target.closest('.map-dock-btn');
        if (!btn || btn.hidden) return;
        setMapSheet(btn.dataset.sheet);
    });
    const chartSwitch = document.getElementById('atlas-chart-switch');
    setAtlasChartKind(atlasChartKind);
    if (chartSwitch) {
        chartSwitch.addEventListener('click', (event) => {
            const btn = event.target.closest('[data-atlas-chart]');
            if (!btn) return;
            const requestedKind = btn.dataset.atlasChart === 'trend' ? 'trend' : 'rank';
            const requestedProvince = selectedProvince;
            setAtlasChartKind(requestedKind);

            if (isCompactMap() && requestedProvince) {
                // On iOS Safari the newly revealed canvas must be recreated
                // after its wrapper has completed the display change.
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        const stillCurrent = atlasChartKind === requestedKind
                            && selectedProvince === requestedProvince
                            && document.body.classList.contains('map-sheet-charts');
                        if (stillCurrent) updateRightPanel(requestedProvince);
                    });
                });
            }
        });
    }
    const syncDock = () => {
        const current = [...document.body.classList]
            .find(name => name.startsWith('map-sheet-'));
        const sheet = current ? current.slice('map-sheet-'.length) : 'map';
        const mobileAtlas = isCompactMap() && document.documentElement.classList.contains('atlas-view');
        if (!mobileAtlas) {
            dock.hidden = true;
            document.body.classList.remove('map-sheet-map', 'map-sheet-details', 'map-sheet-topics', 'map-sheet-charts', 'map-sheet-charts-trend', 'map-sheet-charts-rank');
            return;
        }
        dock.hidden = false;
        setMapSheet(sheet);
    };
    window.addEventListener('resize', debounce(function () {
        syncDock();
    }, 150));
    syncDock();
    if (typeof MutationObserver === 'function') {
        let lastAtlas = document.documentElement.classList.contains('atlas-view');
        const mo = new MutationObserver(function () {
            const atlas = document.documentElement.classList.contains('atlas-view');
            if (isCompactMap() && atlas === lastAtlas) return;
            lastAtlas = atlas;
            syncDock();
        });
        mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
}

window.addEventListener('DOMContentLoaded', () => {
    initCurtainBannerOffset();
    initCurtainReveal();
    bindMapPanelDock();
    if (!sessionStorage.getItem('welcomeShown')) {
        const overlay = document.getElementById('welcome-overlay');
        if (overlay) {
            overlay.style.display = 'flex';
            overlay.style.opacity = '1';
        }
        sessionStorage.setItem('welcomeShown', 'true');
    }
});

applyChartDefaults();

// Chart.js is normally loaded locally by the page before this deferred script runs.
// A CDN retry remains available only if that local asset is unavailable.
let atlasChartLibraryPromise = null;

function ensureAtlasChartLibrary() {
    if (typeof Chart !== 'undefined') {
        applyChartDefaults();
        return Promise.resolve();
    }
    if (atlasChartLibraryPromise) return atlasChartLibraryPromise;

    const fallbackUrls = [
        'https://unpkg.com/chart.js@4.5.1/dist/chart.umd.min.js',
        'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js'
    ];

    atlasChartLibraryPromise = new Promise((resolve, reject) => {
        let fallbackIndex = 0;

        function tryNextFallback() {
            if (fallbackIndex >= fallbackUrls.length) {
                reject(new Error('Chart.js could not be loaded'));
                return;
            }

            const script = document.createElement('script');
            script.src = fallbackUrls[fallbackIndex++];
            script.async = true;
            script.onload = () => {
                if (typeof Chart === 'undefined') {
                    script.remove();
                    tryNextFallback();
                    return;
                }
                applyChartDefaults();
                resolve();
            };
            script.onerror = () => {
                script.remove();
                tryNextFallback();
            };
            document.head.appendChild(script);
        }

        tryNextFallback();
    }).catch(err => {
        atlasChartLibraryPromise = null;
        throw err;
    });

    return atlasChartLibraryPromise;
}

const API_BASE_URL = window.API_BASE_URL;

const atlasTrendCache = {};
let trendPanelFetchGen = 0;

async function fetchJson(url) {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) throw new Error(`API error: ${response.status}`);
    return response.json();
}

async function fetchAtlasTrend(province, topic) {
    const key = await SITE.dataUrl(
        `${API_BASE_URL}/api/atlas/trend?province=${encodeURIComponent(province)}&topic=${encodeURIComponent(topic)}`
    );
    if (atlasTrendCache[key]) return atlasTrendCache[key];
    const data = await fetchJson(key);
    const series = data.series || [];
    atlasTrendCache[key] = series;
    return series;
}

function persistAppTheme(accent) {
    try {
        if (accent) sessionStorage.setItem('themeTopicAccent', accent);
    } catch (e) {}
}

function interpolateColor(c1, c2, factor) {
    let r = Math.round(c1.r + factor * (c2.r - c1.r));
    let g = Math.round(c1.g + factor * (c2.g - c1.g));
    let b = Math.round(c1.b + factor * (c2.b - c1.b));
    return `rgb(${r}, ${g}, ${b})`;
}

const heatStages = 7;
let currentLowerRgb = {r:230, g:240, b:255}; 
let currentUpperRgb = {r:0, g:120, b:215};
let hoveredStageIndex = null;

function atlasLegendStageForScore(score) {
    const value = Number(score);
    if (!Number.isFinite(value)) return null;
    // Seven parcels need seven intervals; the final interval includes 100.
    return Math.min(heatStages - 1, Math.floor(Math.max(0, Math.min(100, value)) / 100 * heatStages));
}

function initLegend() {
    const bar = document.getElementById('legend-bar');
    const pointer = document.getElementById('score-pointer');
    bar.innerHTML = '';
    bar.appendChild(pointer);

    for(let i=0; i<heatStages; i++) {
        let scoreVal = (i / (heatStages - 1)) * 100;
        let seg = document.createElement('div');
        seg.className = 'legend-segment';
        seg.style.backgroundColor = getHeatmapColor(scoreVal);
        
        seg.addEventListener('mouseenter', () => { hoveredStageIndex = i; updateMapStyles(); });
        seg.addEventListener('mouseleave', () => { hoveredStageIndex = null; updateMapStyles(); });
        bar.appendChild(seg);
    }
    updateLegendTitle();
}

function updateLegendTitle() {
    const el = document.getElementById('legend-title-text');
    if (!el) return;
    el.textContent = selectedProvince || currentIndex || '';
}

let topicsData = []; let trendScoreData = []; 

// Latest-year trend_score rows, used wherever the map previously read map_scores
let mapScoresLookup = {}; // mapScoresLookup[province_name] = { [topic_name]: row }
let mapScoresByTopic = {}; // mapScoresByTopic[topic_name] = [ rows ]
let mapProvincePop = {}; // Latest value and year for each province.

let currentIndex = "";
let map, geojsonLayer;
let rankingBarChart = null;
let trendChartInstance = null;
let loadedGeoJSON = null;
let selectedProvince = null;

function latestYearByKey(rows, keyName) {
    const latest = {};
    (rows || []).forEach(row => {
        const key = row[keyName];
        const year = Number(row.year);
        if (!key || !Number.isFinite(year)) return;
        if (latest[key] === undefined || year > latest[key]) latest[key] = year;
    });
    return latest;
}

function buildMapScoresLookup() {
    mapScoresLookup = {};
    mapScoresByTopic = {};
    if (!Array.isArray(trendScoreData)) return;

    const latestYearByTopic = latestYearByKey(trendScoreData, 'topic_name');
    trendScoreData.forEach(row => {
        const topic = row.topic_name;
        if (Number(row.year) !== latestYearByTopic[topic]) return;

        const prov = row.province_name;
        if (!prov || prov === 'کل کشور') return;
        if (!mapScoresLookup[prov]) mapScoresLookup[prov] = {};
        mapScoresLookup[prov][topic] = row;

        if (!mapScoresByTopic[topic]) mapScoresByTopic[topic] = [];
        mapScoresByTopic[topic].push(row);
    });
}

function buildProvincePopLookup(rows) {
    mapProvincePop = {};
    const latestYearByProv = latestYearByKey(rows, 'province_name');
    (rows || []).forEach(row => {
        const prov = row.province_name;
        if (!prov) return;
        if (row.year != null && Number(row.year) !== latestYearByProv[prov]) return;
        if (row.province_pop == null) return;
        mapProvincePop[prov] = {value:Number(row.province_pop), year:row.year};
    });
}

// Both renderers use the same boundary data, independent of the map provider.
let provinceGeometry;
function loadProvinceGeometry() {
    if (!provinceGeometry) {
        provinceGeometry = fetchJson(SITE.staticFile('data/iran.geojson')).catch(error => {
            provinceGeometry = null;
            throw error;
        });
    }
    return provinceGeometry;
}

let atlasMapReady;
function ensureAtlasMap() {
    if (!atlasMapReady) atlasMapReady = prepareAtlasMap();
    return atlasMapReady;
}

async function prepareAtlasMap() {
    if (!await atlasDataReady) return;
    try {
        if (typeof L === 'undefined') {
            const base = 'https://static.neshan.org/sdk/leaflet/v1.9.4/neshan-sdk/v1.0.8/index.';
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = base + 'css';
            document.head.append(css);
            await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = base + 'js';
                script.onload = resolve;
                script.onerror = reject;
                document.head.append(script);
            });
        }
        const boundaries = await loadProvinceGeometry();
        await initMap();
        renderMapData(boundaries);
        map.whenReady(() => scheduleMapSync({ animate: false }));
    } catch (error) {
        console.error('Unable to initialize Atlas map:', error);
        const target = document.getElementById('map');
        target.textContent = 'بارگذاری نقشه ممکن نشد. لطفاً دوباره تلاش کنید.';
        target.setAttribute('role', 'alert');
    }
}

async function loadAllData() {
    try {
        const response = await dashboardFetch(`${API_BASE_URL}/api/init-atlas`, { credentials: 'include' });
        if (!response.ok) throw new Error(`API error: ${response.statusText}`);
        
        const data = await response.json();
        topicsData = data.topics || [];
        trendScoreData = data.trend_score || [];

        buildMapScoresLookup();
        buildProvincePopLookup(data.province_pop);

        // Map state can restore the last Atlas topic, but home chrome must
        // keep the topic accent from the page the user left via Logo.
        const onHome = window.location.hash !== '#atlas';
        const homeAc = sessionStorage.getItem('themeTopicAccent');
        const keepHomeTheme = onHome && !!homeAc;

        let savedTopic = sessionStorage.getItem('atlasSelectedTopic');
        const savedTopicObj = savedTopic && topicsData.find(t => t.topic_name === savedTopic);
        if (savedTopicObj) {
            currentIndex = savedTopic;
            updateTopicColors(savedTopicObj, { skipChrome: keepHomeTheme });
        } else if (topicsData.length > 0) {
            const initial = topicsData.find(t => t.topic_name === 'شاخص جامع فرهنگی اجتماعی') || topicsData[0];
            currentIndex = initial.topic_name;
            updateTopicColors(initial, { skipChrome: keepHomeTheme });
        }

        if (keepHomeTheme) {
            setTopicChrome(homeAc);
        }
        
        initUI();
        initLegend();
        const rightPanel = document.getElementById('right-panel');
        if (rightPanel) rightPanel.classList.add('show-panel');
        updateDefaultPanel();
        return true;
    } catch (err) {
        console.error('Atlas data unavailable:', err);
        document.getElementById('map').textContent = 'داده‌های اطلس در دسترس نیست.';
        return false;
    }
}

function updateTopicColors(tObj, options = {}) {
    if (tObj?.topic_name === 'شاخص جامع فرهنگی اجتماعی') {
        // Use the homepage palette while keeping the Atlas scale fixed at 0–100.
        currentLowerRgb = {r:239, g:233, b:204};
        currentUpperRgb = {r:87, g:91, b:35};
    } else if(tObj && tObj.lower_color && tObj.upper_color) {
        currentLowerRgb = hexToRgb(tObj.lower_color);
        currentUpperRgb = hexToRgb(tObj.upper_color);
    } else {
        currentLowerRgb = {r:230, g:240, b:255}; 
        currentUpperRgb = {r:0, g:120, b:215};
    }

    if (options && options.skipChrome) return;

    const accentHex = (tObj && tObj.master_color) ? tObj.master_color : (tObj && tObj.upper_color) ? tObj.upper_color : '#0078d7';
    setTopicChrome(accentHex);
    persistAppTheme(accentHex);
}

function getHeatmapColor(score) {
    let factor = Number(score) / 100;
    if (factor > 1) factor = 1; if (factor < 0) factor = 0;
    return interpolateColor(currentLowerRgb, currentUpperRgb, factor);
}

function setTopicItemActive(item, isActive) {
    item.classList.toggle('active', isActive);
    item.setAttribute('aria-pressed',String(isActive));
    const logo = item.querySelector('.index-item-img');
    if (!logo) return;

    const logoUrl = isActive ? logo.dataset.activeBg : logo.dataset.normalBg;
    if (logo.hasAttribute('data-bg')) logo.dataset.bg = logoUrl;
    else logo.style.backgroundImage = cssUrl(logoUrl);
}

function initUI() {
    const selector = document.getElementById('atlas-province');
    document.getElementById('pick-atlas-province').onclick = () => {
        selector.focus();
        if (navigator.userActivation?.isActive) selector.showPicker?.();
    };
    const markers = document.getElementById('left-chart-markers');
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(layoutTopicMarkers).observe(markers);
    const names = Object.keys(mapScoresLookup).sort((a,b) => a.localeCompare(b,'fa'));
    selector.append(...names.map(name => new Option(name,name)));
    selector.disabled = !names.length;
    selector.addEventListener('change', () => {
        if (!selector.value) return clearSelection();
        restoreSelectedProvince(selector.value);
        if (isCompactMap() && !document.body.classList.contains('map-sheet-topics')) setMapSheet('charts');
    });
    const list = document.getElementById('index-list');
    list.innerHTML = '';
    const count = Math.max(1, topicsData.length);
    list.style.setProperty('--topic-count', String(count));
    
    topicsData.forEach(t => {
        const li = document.createElement('li');
        const isActive = t.topic_name === currentIndex;
        li.className = 'index-item' + (isActive ? ' active' : '');
        
        li.tabIndex = 0;
        li.setAttribute('role','button');
        li.setAttribute('aria-pressed',String(isActive));
        li.onkeydown = event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                li.click();
            }
        };
        const img = document.createElement('div');
        img.className = 'index-item-img lazy-bg bg-placeholder';
        img.dataset.normalBg = SITE.asset(`images/تاپیک ${t.topic_name}.webp`);
        img.dataset.activeBg = SITE.asset(`images/تاپیک ${t.topic_name}-active.webp`);
        img.dataset.bg = isActive ? img.dataset.activeBg : img.dataset.normalBg;
        const activeLogoPreloader = new Image();
        activeLogoPreloader.src = img.dataset.activeBg;
        const label = document.createElement('span');
        label.className = 'index-item-text';
        label.textContent = t.topic_name;
        li.append(img, label);

        if (list.childElementCount) {
            const divider = document.createElement('li');
            divider.className = 'index-divider';
            divider.setAttribute('aria-hidden', 'true');
            list.appendChild(divider);
        }

        li.addEventListener('click', () => {
            document.querySelectorAll('.index-item').forEach(el => setTopicItemActive(el, el === li));
            currentIndex = t.topic_name;
            li.scrollIntoView({block:'nearest',inline:'nearest'});
            
            // Save active topic context for seamless returns
            sessionStorage.setItem('atlasSelectedTopic', currentIndex);
            
            updateTopicColors(t);
            updateMapStyles();
            initLegend();
            updatePointer();
            
            document.getElementById('right-panel').classList.add('show-panel');

            if (selectedProvince) updateRightPanel(selectedProvince);
            else updateDefaultPanel();
        });
        list.appendChild(li);
    });

    initLazyBackgrounds(list);
    list.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
}

function restoreSelectedProvince(provName) {
    if (!provName || !mapScoresLookup[provName]) return;
    selectedProvince = provName;
    try { sessionStorage.setItem('atlasSelectedProvince', provName); } catch(e) {}
    const bounds = selectedProvinceBounds();
    if (bounds && !isCompactMap()) fitMapTo(bounds, { animate:true, maxZoom:MAP_MAX_ZOOM, duration:1.6 });
    updateRightPanel(provName);
    updateLegendTitle();
    updateMapStyles();
    updatePointer();
}

function updatePointer() {
    const pointer = document.getElementById('score-pointer');
    const pointerLabel = document.getElementById('pointer-label');
    const score = getProvinceScore(selectedProvince, currentIndex);
    if (score != null) {
        pointer.style.display = 'flex'; // Changed to 'flex' for the new circle UI
        pointer.style.left = Math.max(0, Math.min(100, score)) + '%';
        pointerLabel.innerText = toFa(Math.round(score));
    } else {
        pointer.style.display = 'none';
    }
}

function getProvinceScore(province, topic) {
    const score = mapScoresLookup[province]?.[topic]?.index_score;
    return score != null && Number.isFinite(Number(score)) ? Number(score) : null;
}

function atlasOverview() {
    document.getElementById('left-popup-title').textContent = 'شاخص‌های استان';
    document.getElementById('left-province-hint').hidden = false;
    document.getElementById('left-chart-container').hidden = true;
    const rows = (mapScoresByTopic[currentIndex] || [])
        .filter(row => row.index_score != null && Number.isFinite(Number(row.index_score)))
        .sort((a,b) => b.index_score - a.index_score);
    const summary = document.getElementById('province-pick-hint');
    summary.replaceChildren();
    const label = document.createElement('strong');
    label.textContent = 'دامنه امتیاز استان‌ها';
    const values = document.createElement('b');
    values.textContent = rows.length
        ? Number(rows.at(-1).index_score).toLocaleString('fa-IR') + ' تا ' + Number(rows[0].index_score).toLocaleString('fa-IR')
        : 'بدون داده';
    summary.append(label, values, 'برای مشاهده رتبه و روند تغییرات، یک استان را انتخاب کنید.');
}

// Keep the dots on their true 0–100 positions. Only the labels move to
// accommodate closely spaced scores on either side of the scale.
function layoutTopicMarkers() {
    const host = document.getElementById('left-chart-markers');
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height) return;
    const lines = document.getElementById('topic-leaders');
    lines.replaceChildren();
    for (const side of [-1, 1]) {
        const markers = Array.from(host.children)
            .filter(btn => !btn.hidden && Number(btn.dataset.side) === side)
            .map(btn => ({btn, y:height * (1 - Number(btn.dataset.score) / 100)}))
            .sort((a,b) => a.y - b.y);
        const gap = Math.min(46, height / Math.max(1, markers.length - 1));
        let next = 0;
        for (const item of markers) {
            item.label = Math.max(item.y, next);
            next = item.label + gap;
        }
        next = height;
        for (const item of markers.reverse()) {
            const {btn, y} = item;
            const label = Math.min(item.label, next);
            next = label - gap;
            btn.style.top = label + 'px';
            const x = width / 2 + side * 18;
            const line = document.createElementNS(lines.namespaceURI, 'line');
            line.setAttribute('x1', x);
            line.setAttribute('x2', width / 2 + side * 38);
            line.setAttribute('y1', y);
            line.setAttribute('y2', label);
            const dot = document.createElementNS(lines.namespaceURI, 'circle');
            dot.setAttribute('cx', x);
            dot.setAttribute('cy', y);
            dot.setAttribute('r', btn.getAttribute('aria-pressed') === 'true' ? 5 : 3.5);
            dot.setAttribute('fill', btn.dataset.color);
            lines.append(line, dot);
        }
    }
}

function renderTopicScores(province) {
    const host = document.getElementById('left-chart-markers');
    const caption = document.getElementById('left-chart-caption');
    document.getElementById('left-province-hint').hidden = true;
    document.getElementById('left-chart-container').hidden = false;
    document.getElementById('left-popup-title').textContent = 'شاخص‌های ' + province;

    if (!host.childElementCount) {
        const topics = document.querySelectorAll('#index-list .index-item');
        topicsData.forEach((topic, i) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'topic-marker';
            btn.dataset.side = i < Math.floor(topicsData.length / 2) ? -1 : 1;
            btn.dataset.color = topic.upper_color || '#585a25';
            const img = document.createElement('img');
            img.alt = '';
            img.src = SITE.asset('images/تاپیک ' + topic.topic_name + '.webp');
            img.onerror = () => { img.hidden = true; };
            btn.append(img, document.createElement('span'));
            btn.onmouseenter = btn.onfocus = () => { caption.textContent = btn.title; };
            btn.onmouseleave = btn.onblur = () => { caption.textContent = currentIndex; };
            btn.onclick = () => topics[i].click();
            host.append(btn);
        });
    }
    caption.textContent = currentIndex;
    topicsData.forEach(({topic_name}, i) => {
        const btn = host.children[i];
        const score = getProvinceScore(province, topic_name);
        btn.hidden = score == null;
        if (btn.hidden) return;
        btn.dataset.score = Math.max(0, Math.min(100, score));
        btn.title = topic_name + ' · ' + score.toLocaleString('fa-IR');
        btn.setAttribute('aria-label', btn.title);
        btn.setAttribute('aria-pressed', String(topic_name === currentIndex));
        btn.lastElementChild.textContent = toFa(Math.round(score));
    });
    layoutTopicMarkers();
}

function clearSelection() {
    sessionStorage.removeItem('atlasSelectedProvince');
    if (!selectedProvince) return;
    selectedProvince = null;
    updateLegendTitle();

    updateMapStyles();
    map?.closePopup();
    if (isCompactMap()) setMapSheet('map');

    setTimeout(() => {
        refitMapView({ animate: true }); 
    }, 100);

    document.getElementById('province-details').style.display = 'block';
    updateDefaultPanel();
}

async function initMap() {
    if (typeof L === 'undefined') throw new Error('Neshan map SDK did not load.');
    const response = await fetch(`${API_BASE_URL}/api/maps/config`, {
        credentials: 'include', cache: 'no-store'
    });
    if (!response.ok) throw new Error(`Map configuration unavailable: ${response.status}`);
    const config = await response.json();
    if (typeof config.key !== 'string' || !config.key.trim()) {
        throw new Error('Neshan map key is missing.');
    }
    map = new L.Map('map', {
        key: config.key,
        maptype: config.maptype,
        zoomSnap: 0.5,
        minZoom: worldMinZoom(),
        maxZoom: MAP_MAX_ZOOM,
        zoomControl: false,
        // Mobile resizing is already managed by our observer and visibility guard.
        trackResize: !isCompactMap(),
        worldCopyJump: false,
        maxBounds: MAP_WORLD_BOUNDS,
        maxBoundsViscosity: 1.0
    }).setView(MAP_HOME_CENTER, MAP_HOME_ZOOM);
    // Hide Leaflet's default branding/flag; retain Neshan's layer attribution.
    map.attributionControl.setPrefix(false);
    map.on('click', clearSelection);
    requestAnimationFrame(() => {
        if (map && mapContainerHasSize()) {
            map.invalidateSize({ animate: false, pan: false });
        }
    });

    const el = map.getContainer();
    if (el && typeof ResizeObserver !== 'undefined') {
        let lastW = el.clientWidth;
        let lastH = el.clientHeight;
        const ro = new ResizeObserver(() => {
            const w = el.clientWidth;
            const h = el.clientHeight;
            if (w < 2 || h < 2 || (w === lastW && h === lastH)) return;
            lastW = w;
            lastH = h;
            if (isMobileAtlasCovered() || deferMobileCurtainMapSync()) return;
            map.invalidateSize({ animate: false, pan: false });
            refitMapView({ animate: false });
        });
        ro.observe(el);
    }
}

// Leaflet layers are recreated with the geometry; weak keys do not retain old maps.
const atlasLayerStyles = new WeakMap();
const atlasLayerTooltips = new WeakMap();

function atlasProvinceStyle(provName) {
    const score = getProvinceScore(provName, currentIndex);
    const fillColor = score == null ? '#d6d3cc' : getHeatmapColor(score);
    let fillOpacity = 0.85, color = '#ffffff', weight = 1.5;
    if (hoveredStageIndex !== null) {
        if (score != null && atlasLegendStageForScore(score) === hoveredStageIndex) {
            fillOpacity = 0.95; color = '#000'; weight = 2.5;
        } else {
            fillOpacity = 0.15; color = '#ccc'; weight = 1;
        }
    }
    if (provName === selectedProvince) {
        color = '#393619'; weight = 3;
        if (hoveredStageIndex === null) fillOpacity = 0.9;
    }
    return {color, weight, fillColor, fillOpacity};
}

function applyAtlasProvinceStyle(layer, provName, hovered = false) {
    const style = atlasProvinceStyle(provName);
    if (hovered) style.fillOpacity = 0.95;
    const previous = atlasLayerStyles.get(layer);
    if (previous && Object.keys(style).every(key => previous[key] === style[key])) return;
    layer.setStyle(style);
    atlasLayerStyles.set(layer, style);
}

function updateMapStyles() {
    if (!geojsonLayer) return;
    geojsonLayer.eachLayer(layer => {
        const provName = layer.feature.properties.ProvincNam || 'استان ناشناخته';
        const score = getProvinceScore(provName, currentIndex);
        const tooltip = `<strong>${provName}</strong><br/><span style="color:var(--ui-primary);font-weight:bold;">امتیاز: ${score ?? 'بدون داده'}</span>`;
        if (atlasLayerTooltips.get(layer) !== tooltip) {
            layer.setTooltipContent(tooltip);
            atlasLayerTooltips.set(layer, tooltip);
        }
        applyAtlasProvinceStyle(layer, provName);
    });
}

function renderMapData(geojsonData) {
    loadedGeoJSON = geojsonData;
    geojsonLayer = L.geoJSON(geojsonData, {
        onEachFeature: function (feature, layer) {
            const provName = feature.properties.ProvincNam || "استان ناشناخته";
            
            layer.bindTooltip("", { sticky: true, className: 'custom-tooltip' });
            
            layer.on('mouseover', (e) => {
                applyAtlasProvinceStyle(e.target, provName, true);
                e.target.bringToFront();
            });
            layer.on('mouseout', () => { applyAtlasProvinceStyle(layer, provName); });
            layer.on('click', (e) => {
                L.DomEvent.stopPropagation(e);
                const pathEl = (e.target && typeof e.target.getElement === 'function' && e.target.getElement())
                    || (e.originalEvent && e.originalEvent.target);
                if (pathEl && typeof pathEl.blur === 'function') pathEl.blur();
                
                selectedProvince = provName;
                
                // CHANGE 2: Immediately persist choice to browser memory for returning
                sessionStorage.setItem('atlasSelectedProvince', provName);
                updateLegendTitle();

                updateMapStyles();
                updatePointer();
                
                document.getElementById('right-panel').classList.add('show-panel');
                updateRightPanel(provName);
                const bounds = layer.getBounds();
                requestAnimationFrame(() => {
                    fitMapTo(bounds, { animate: true, maxZoom: MAP_MAX_ZOOM, duration: 1.6 });
                });
            });
        }
    }).addTo(map);
    
    updateMapStyles(); 
    updateDefaultPanel();

    if (window.location.hash === '#atlas') {
        let savedProv = sessionStorage.getItem('atlasSelectedProvince');
        if (savedProv) {
            restoreSelectedProvince(savedProv);
        } else {
            refitMapView({ animate: false });
        }
    } else {
        refitMapView({ animate: false });
    }
}

function renderTopicDetails(desc) {
    const year = mapScoresByTopic[currentIndex]?.[0]?.year;
    document.getElementById('atlas-topic').textContent = currentIndex;
    document.getElementById('atlas-year').textContent = year ? 'سال ' + toFa(year) : '';
    document.getElementById('atlas-province').value = selectedProvince || '';
    const host = document.getElementById('province-details');
    if (!host) return;
    host.replaceChildren();
    const kicker = document.createElement('p');
    kicker.className = 'index-kicker';
    kicker.textContent = 'درباره شاخص';
    const box = document.createElement('div');
    box.className = 'index-description-text';
    box.textContent = desc || '';
    host.append(kicker, box);
}

function updateDefaultPanel() {
    atlasOverview();
    document.getElementById('atlas-chart-switch').hidden = true;
    const tObj = topicsData.find(t => t.topic_name === currentIndex);
    renderTopicDetails(tObj ? tObj.topic_description : '');

    document.getElementById('chart-wrapper').style.display = 'none';
    document.getElementById('trend-wrapper').style.display = 'none';

    const bottomCard = document.querySelector('.right-card-bottom');
    if (bottomCard) {
        if (isCompactMap()) bottomCard.style.removeProperty('display');
        else bottomCard.style.display = 'flex';
    }
    const hint = document.getElementById('province-pick-hint');
    if (hint) hint.hidden = false;
    const header = document.getElementById('bottom-prov-header');
    if (header) header.replaceChildren();

    if (rankingBarChart) { rankingBarChart.destroy(); rankingBarChart = null; }
    if (trendChartInstance) { trendChartInstance.destroy(); trendChartInstance = null; }
    updatePointer();
}

function updateRightPanel(provinceName) {
    renderTopicScores(provinceName);
    document.getElementById('atlas-chart-switch').hidden = false;
    document.getElementById('right-panel').classList.add('show-panel');

    const bottomCard = document.querySelector('.right-card-bottom');
    if (bottomCard) {
        if (isCompactMap()) bottomCard.style.removeProperty('display');
        else bottomCard.style.display = 'flex';
    }
    const hint = document.getElementById('province-pick-hint');
    if (hint) hint.hidden = true;

    const tObj = topicsData.find(t => t.topic_name === currentIndex);
    renderTopicDetails(tObj ? tObj.topic_description : '');
    const pop = mapProvincePop[provinceName];

    const header = document.getElementById('bottom-prov-header');
    header.replaceChildren();
    const row = document.createElement('div');
    row.className = 'prov-head-row';
    const heading = document.createElement('h3');
    heading.textContent = 'استان ' + provinceName;
    const pill = document.createElement('div');
    pill.className = 'prov-pop-pill';
    pill.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>';
    row.append(heading);
    if (pop && Number.isFinite(pop.value)) {
        pill.append(' جمعیت' + (pop.year ? ' ' + toFa(pop.year) : '') + ' · ' + pop.value.toLocaleString('fa-IR'));
        row.append(pill);
    }
    header.appendChild(row);
    const data = mapScoresLookup[provinceName]?.[currentIndex];
    const summary = document.createElement('div');
    summary.className = 'atlas-score';
    summary.textContent = data?.index_score != null
        ? 'امتیاز ' + Number(data.index_score).toLocaleString('fa-IR') +
          (data.province_rank != null ? '  ·  رتبه ' + toFa(data.province_rank) : '')
        : 'بدون داده';
    header.append(summary);

    document.getElementById('chart-wrapper').style.display = 'block';
    document.getElementById('trend-wrapper').style.display = 'block';

    if (typeof Chart === 'undefined') {
        const requestedTopic = currentIndex;
        document.getElementById('chart-wrapper').style.display = 'none';
        document.getElementById('trend-wrapper').style.display = 'none';
        ensureAtlasChartLibrary().then(() => {
            if (selectedProvince === provinceName && currentIndex === requestedTopic) {
                updateRightPanel(provinceName);
            }
        }).catch(err => {
            console.error('Error loading Chart.js for Atlas', err);
            if (selectedProvince === provinceName && currentIndex === requestedTopic && hint) {
                hint.textContent = 'نمایش نمودارها ممکن نشد. دوباره تلاش کنید.';
                hint.hidden = false;
            }
        });
        return;
    }

    const topicRows = mapScoresByTopic[currentIndex] || [];
    const sortedProvs = topicRows.filter(m => m.index_score != null && Number.isFinite(Number(m.index_score)))
        .map(m => ({ name: m.province_name, score: Number(m.index_score) }));
    sortedProvs.sort((a, b) => b.score - a.score);
    let rgbUpperStr = `rgba(${currentUpperRgb.r}, ${currentUpperRgb.g}, ${currentUpperRgb.b}`;
    const topicAccent = (tObj && tObj.master_color) || `rgb(${currentUpperRgb.r}, ${currentUpperRgb.g}, ${currentUpperRgb.b})`;
    const topicAccentRgb = hexToRgb(tObj && tObj.master_color, currentUpperRgb);
    const topicAccentFill = `rgba(${topicAccentRgb.r}, ${topicAccentRgb.g}, ${topicAccentRgb.b}, 0.12)`;
    if (rankingBarChart) { rankingBarChart.destroy(); }
    const canvasRank = document.getElementById('rankingBarChart');
    const compactCharts = isCompactMap();
    const scoreAxis = {
        min: 0,
        max: 100,
        ticks: { font: { size: compactCharts ? 10 : 9 }, color: '#333', stepSize: 25 },
        grid: { color: 'rgba(0,0,0,0.08)' }
    };
    const nameAxis = {
        type: 'category',
        ticks: {
            font: { size: compactCharts ? 8 : 9 },
            color: '#333',
            autoSkip: false,
            maxRotation: compactCharts ? 0 : 90,
            minRotation: compactCharts ? 0 : 90,
            callback: function (value, index) {
                const label = this.getLabelForValue(value);
                if (!compactCharts && index % 2 !== 0) return '';
                return label;
            }
        },
        grid: { display: false }
    };

    rankingBarChart = new Chart(canvasRank, {
        type: 'bar',
        data: {
            labels: sortedProvs.map(p => p.name),
            datasets: [{
                label: 'امتیاز', data: sortedProvs.map(p => p.score),
                backgroundColor: sortedProvs.map(p => p.name === provinceName ? '#e11d48' : getHeatmapColor(p.score)),
                borderColor: sortedProvs.map(p => p.name === provinceName ? '#9f1239' : rgbUpperStr + ', 1)'),
                borderWidth: 1, borderRadius: 4
            }]
        },
        options: {
            indexAxis: compactCharts ? 'y' : 'x',
            responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
            scales: compactCharts
                ? { x: scoreAxis, y: nameAxis }
                : { x: nameAxis, y: scoreAxis }
        }
    });

    if (trendChartInstance) { trendChartInstance.destroy(); trendChartInstance = null; }
    const tCanvas = document.getElementById('trendChartPanel');
    const panelGen = ++trendPanelFetchGen;
    fetchAtlasTrend(provinceName, currentIndex).then(series => {
        if (panelGen !== trendPanelFetchGen) return;
        if (selectedProvince !== provinceName || currentIndex === "") return;
        const pTrends = (series || []).slice().sort((a, b) => Number(a.year) - Number(b.year));
        if (trendChartInstance) { trendChartInstance.destroy(); }
        trendChartInstance = new Chart(tCanvas, {
            type: 'line',
            data: {
                labels: pTrends.map(tr => tr.year),
                datasets: [{
                    label: 'روند زمانی',
                    data: pTrends.map(tr => Number(tr.index_score)),
                    borderColor: topicAccent,
                    backgroundColor: topicAccentFill,
                    borderWidth: 2, fill: true,
                    pointBackgroundColor: topicAccent, pointRadius: 4, tension: 0.3
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: false,
                animation: false,
                plugins: {
                    legend: { display: false },
                    title: { display: true, text: 'روند زمانی', font: { family: 'PeydaFaNumWeb' }, color: '#333' }
                },
                scales: {
                    x: { ticks: { font: { size: 10 }, color: '#555' }, grid: { display: false } },
                    y: { min: 0, max: 100, ticks: { font: { size: 10 }, color: '#555', stepSize: 25 }, grid: { color: 'rgba(0,0,0,0.08)' } }
                }
            }
        });
    }).catch(err => console.error('Error loading atlas trend', err));
}

// Responsive resize handling: keep maps and charts sized correctly across displays
const onGlobalResize = debounce(() => {
    // Keyboard/browser-chrome resizes must not refit the map hidden under account forms.
    if (isMobileAtlasCovered() || deferMobileCurtainMapSync()) return;
    try { if (map && typeof map.invalidateSize === 'function') map.invalidateSize(true); } catch (e) {}
    try { refitMapView({ animate: false }); } catch (e) {}
    try { if (rankingBarChart && typeof rankingBarChart.resize === 'function') rankingBarChart.resize(); } catch (e) {}
    try { if (trendChartInstance && typeof trendChartInstance.resize === 'function') trendChartInstance.resize(); } catch (e) {}
}, 150);
window.addEventListener('resize', onGlobalResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', onGlobalResize);

const atlasDataReady = loadAllData();
