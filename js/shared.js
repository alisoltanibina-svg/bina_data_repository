// File: shared.js
// Purpose: Shared helpers for the dashboard and account pages.

function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
}

function cssUrl(path) {
    return 'url(' + JSON.stringify(String(path || '')) + ')';
}

function hexToRgb(hex, fallback) {
    const fb = fallback || { r: 0, g: 120, b: 215 };
    if (!hex) return { r: fb.r, g: fb.g, b: fb.b };
    let h = String(hex).trim().replace('#', '');
    if (h.length === 3 && /^[a-f\d]{3}$/i.test(h)) {
        h = h.split('').map(ch => ch + ch).join('');
    }
    if (!/^[a-f\d]{6}$/i.test(h)) return { r: fb.r, g: fb.g, b: fb.b };
    return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16)
    };
}

function toFa(num) {
    if (num === null || num === undefined) return '';
    return String(num).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
}

function debounce(fn, wait) {
    let t;
    return function (...args) {
        clearTimeout(t);
        t = setTimeout(() => fn.apply(this, args), wait);
    };
}

function initLazyBackgrounds(root) {
    const lazyEls = Array.from((root || document).querySelectorAll('[data-bg]'));
    if (lazyEls.length === 0) return;

    function applyBg(el) {
        const url = el.dataset.bg;
        if (url) {
            el.style.backgroundImage = cssUrl(url);
            el.removeAttribute('data-bg');
            el.classList.remove('bg-placeholder');
        }
    }

    if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((entries, obs) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                applyBg(entry.target);
                obs.unobserve(entry.target);
            });
        }, { rootMargin: '200px 0px' });
        lazyEls.forEach((el) => io.observe(el));
        return;
    }
    lazyEls.forEach(applyBg);
}

function positionNoticeByAnchor(notice, anchor) {
    const anchorRect = anchor.getBoundingClientRect();
    const noticeRect = notice.getBoundingClientRect();
    const edgeGap = 8;
    const anchorGap = 10;
    const left = Math.min(
        window.innerWidth - noticeRect.width - edgeGap,
        Math.max(edgeGap, anchorRect.left + (anchorRect.width - noticeRect.width) / 2)
    );
    const above = anchorRect.top - noticeRect.height - anchorGap;
    const below = anchorRect.bottom + anchorGap;
    const top = above >= edgeGap
        ? above
        : Math.min(below, window.innerHeight - noticeRect.height - edgeGap);

    notice.style.left = `${Math.round(left)}px`;
    notice.style.top = `${Math.round(Math.max(edgeGap, top))}px`;
}

function showNotice(message, kind, anchor) {
    kind = kind || 'error';
    let el = document.getElementById('app-notice');
    if (!el) {
        el = document.createElement('div');
        el.id = 'app-notice';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
    }
    el.textContent = message;
    el.dataset.kind = kind;
    el.hidden = false;
    if (anchor && typeof anchor.getBoundingClientRect === 'function') {
        el.dataset.anchored = 'true';
        positionNoticeByAnchor(el, anchor);
    } else {
        delete el.dataset.anchored;
        el.style.removeProperty('left');
        el.style.removeProperty('top');
    }
    clearTimeout(showNotice._timer);
    showNotice._timer = setTimeout(() => {
        el.hidden = true;
    }, 4200);
}

document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-unavailable-page]');
    if (button) {
        showNotice('متأسفیم؛ این صفحه فعلاً در دسترس نیست', 'error', button);
        return;
    }

    const notice = document.getElementById('app-notice');
    if (notice && notice.dataset.anchored === 'true') {
        notice.hidden = true;
        clearTimeout(showNotice._timer);
    }
});

function applyChartDefaults() {
    if (typeof Chart === 'undefined') return false;
    if (typeof ChartDataLabels !== 'undefined') {
        try {
            Chart.register(ChartDataLabels);
        } catch (e) {}
    }
    Chart.defaults.font.family = "'PeydaFaNumWeb', Tahoma, sans-serif";
    Chart.defaults.color = '#333333';
    Chart.defaults.devicePixelRatio = window.devicePixelRatio || 1;
    if (Chart.defaults.animation === false) Chart.defaults.animation = {};
    if (Chart.defaults.animation) Chart.defaults.animation.duration = 1000;
    return true;
}

function setTopicChrome(accentHex) {
    const hex = accentHex || '#0078d7';
    document.documentElement.style.setProperty('--topic-accent', hex);
}

function onReady(fn) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fn);
    } else {
        fn();
    }
}

function toEnDigits(raw) {
    return String(raw || '')
        .replace(/[۰-۹]/g, d => '0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)])
        .replace(/[٠-٩]/g, d => '0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)]);
}

function digitsOnlyPhone(raw) {
    return toEnDigits(raw).replace(/[^0-9]/g, '').slice(0, 11);
}

function normalizeOtpCode(raw) {
    return toEnDigits(String(raw || ''))
        .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e\ufeff]/g, '')
        .replace(/[^0-9]/g, '')
        .slice(0, 6);
}

function setOtpValue(input, raw) {
    if (!input) return;
    if (typeof input._setOtpValue === 'function') {
        input._setOtpValue(raw);
        return;
    }
    input.value = normalizeOtpCode(raw);
}

function focusOtpInput(input) {
    if (!input) return;
    if (typeof input._focusOtpInput === 'function') {
        input._focusOtpInput();
        return;
    }
    input.focus();
}

function bindOtpInput(input) {
    if (!input || input.dataset.otpBound === 'true') return;
    const container = input.closest('[data-otp-boxes]');
    const digits = container && container.querySelector('.otp-digits');
    if (!container || !digits) return;

    input.dataset.otpBound = 'true';
    const boxes = Array.from({ length: 6 }, (_, index) => {
        const box = document.createElement('input');
        box.type = 'text';
        box.className = 'otp-digit';
        box.inputMode = 'numeric';
        box.autocomplete = 'one-time-code';
        box.maxLength = 6;
        box.pattern = '[0-9]*';
        box.lang = 'en';
        box.dir = 'ltr';
        box.setAttribute('aria-label', `رقم ${index + 1} از ۶`);
        digits.appendChild(box);
        return box;
    });

    const write = raw => {
        const values = Array.isArray(raw)
            ? raw.map(value => normalizeOtpCode(value).slice(0, 1))
            : normalizeOtpCode(raw).split('');
        while (values.length < boxes.length) values.push('');
        input.value = values.join('');
        boxes.forEach((box, index) => { box.value = values[index] || ''; });
    };
    const focusAt = index => boxes[Math.max(0, Math.min(5, index))].focus({
        preventScroll: window.matchMedia('(max-width: 767px)').matches
    });
    const replaceFrom = (index, raw) => {
        const value = normalizeOtpCode(raw);
        const current = boxes.map(box => box.value);
        if (!value) current[index] = '';
        else value.split('').forEach((digit, offset) => {
            if (index + offset < boxes.length) current[index + offset] = digit;
        });
        write(current);
        if (value) focusAt(Math.min(index + value.length, boxes.length - 1));
    };

    boxes.forEach((box, index) => {
        box.addEventListener('focus', () => box.select());
        box.addEventListener('input', () => {
            const value = normalizeOtpCode(box.value);
            if (value.length === boxes.length) {
                write(value);
                focusAt(boxes.length - 1);
            } else replaceFrom(index, value);
        });
        box.addEventListener('paste', event => {
            event.preventDefault();
            const pasted = normalizeOtpCode((event.clipboardData || window.clipboardData).getData('text'));
            if (pasted.length >= boxes.length) write(pasted);
            else replaceFrom(index, pasted);
            focusAt(Math.min(pasted.length >= boxes.length ? 5 : index + pasted.length, 5));
        });
        box.addEventListener('keydown', event => {
            if (event.key === 'Backspace') {
                event.preventDefault();
                if (box.value) replaceFrom(index, '');
                else if (index > 0) { replaceFrom(index - 1, ''); focusAt(index - 1); }
                return;
            }
            if (event.key === 'Delete') { event.preventDefault(); replaceFrom(index, ''); return; }
            if (event.key === 'ArrowLeft' && index > 0) { event.preventDefault(); focusAt(index - 1); return; }
            if (event.key === 'ArrowRight' && index < boxes.length - 1) { event.preventDefault(); focusAt(index + 1); return; }
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !/^[0-9۰-۹٠-٩]$/.test(event.key)) event.preventDefault();
        });
    });

    input._setOtpValue = write;
    input._focusOtpInput = () => {
        const firstEmpty = boxes.findIndex(box => !box.value);
        focusAt(firstEmpty === -1 ? boxes.length - 1 : firstEmpty);
    };
    new MutationObserver(() => {
        container.classList.toggle('is-invalid', input.getAttribute('aria-invalid') === 'true');
    }).observe(input, { attributes: true, attributeFilter: ['aria-invalid'] });
    write(input.value);
}
function quietMobileField(input) {
    if (!input) return;
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');
    if (input.getAttribute('autocomplete') === 'one-time-code') return;
    if (window.matchMedia('(max-width: 767px)').matches) {
        if (!input.getAttribute('autocomplete') || input.getAttribute('autocomplete') === 'tel') {
            input.setAttribute('autocomplete', 'off');
        }
        if (!input.readOnly) {
            input.setAttribute('readonly', 'readonly');
            const unlock = () => input.removeAttribute('readonly');
            input.addEventListener('focus', unlock, { once: true });
            input.addEventListener('touchstart', unlock, { once: true });
        }
    }
}

function bindPhoneInput(input) {
    if (!input || input.readOnly || input.disabled) return;
    input.setAttribute('maxlength', '11');
    input.setAttribute('inputmode', 'numeric');
    if (!input.getAttribute('autocomplete')) input.setAttribute('autocomplete', 'off');
    quietMobileField(input);
    const apply = () => {
        const next = digitsOnlyPhone(input.value);
        if (input.value !== next) input.value = next;
    };
    input.addEventListener('input', apply);
    input.addEventListener('blur', apply);
    input.addEventListener('paste', event => {
        event.preventDefault();
        input.value = digitsOnlyPhone((event.clipboardData || window.clipboardData).getData('text'));
    });
    apply();
}

function looksLikeCodeOrUrl(value) {
    const t = String(value || '');
    if (/[<>]/.test(t)) return true;
    if (/https?:\/\/|www\.|javascript:|data:|<\/?[a-z]/i.test(t)) return true;
    return false;
}

function plainTextError(value) {
    if (looksLikeCodeOrUrl(value)) return 'این فیلد نباید شامل پیوند یا کد باشد.';
    return '';
}

function avatarSrc(url) {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    return (typeof API_BASE_URL === 'string' ? API_BASE_URL : '') + url;
}

const BANNER_PROFILE_KEY = 'binaBannerProfile';

function readBannerProfile() {
    try {
        const raw = sessionStorage.getItem(BANNER_PROFILE_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object') return null;
        if (!data.first_name && !data.last_name && !data.avatar_url) return null;
        return data;
    } catch (err) {
        return null;
    }
}

function writeBannerProfile(profile) {
    try {
        if (!profile) {
            sessionStorage.removeItem(BANNER_PROFILE_KEY);
            return;
        }
        sessionStorage.setItem(BANNER_PROFILE_KEY, JSON.stringify({
            id: profile.id,
            first_name: profile.first_name || '',
            last_name: profile.last_name || '',
            role_title: profile.role_title || '',
            organization: profile.organization || '',
            is_admin: profile.is_admin === true,
            avatar_url: profile.avatar_url || ''
        }));
    } catch (err) {}
}

const AUTH_NEXT_KEY = 'bina-auth-next';
const AUTH_NEXT_PAGES = { profiles: true, explorer: true, bubble: true, tickets: true, locations: true, statistics: true };

function setAuthNext(spec) {
    try {
        if (!spec || !AUTH_NEXT_PAGES[spec.page]) {
            sessionStorage.removeItem(AUTH_NEXT_KEY);
            return;
        }
        const search = typeof spec.search === 'string' && spec.search.charAt(0) === '?'
            ? spec.search
            : '';
        sessionStorage.setItem(AUTH_NEXT_KEY, JSON.stringify({ page: spec.page, search: search }));
    } catch (err) {}
}

function takeAuthNext() {
    try {
        const raw = sessionStorage.getItem(AUTH_NEXT_KEY);
        sessionStorage.removeItem(AUTH_NEXT_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || !AUTH_NEXT_PAGES[data.page]) return null;
        const search = typeof data.search === 'string' && data.search.charAt(0) === '?'
            ? data.search
            : '';
        return { page: data.page, search: search };
    } catch (err) {
        return null;
    }
}

function authLoginUrl() {
    return SITE.page('index.html') + '#auth';
}

function hrefForAuthNext(next) {
    if (!next) return '';
    if (next.page === 'tickets') return SITE.page('tickets.html');
    if (next.page === 'profiles') return SITE.page('profiles.html');
    if (next.page === 'locations') return SITE.page('locations.html');
    if (next.page === 'statistics') return SITE.page('statistics.html') + (next.search || '');
    if (next.page === 'explorer') return SITE.page('explorer.html') + (next.search || '');
    if (next.page === 'bubble') return SITE.page('explorer.html');
    return '';
}

function applyBannerAvatar(url) {
    const img = document.getElementById('user-avatar-img');
    const btn = document.getElementById('user-menu-btn');
    if (!img || !btn) return;
    const src = avatarSrc(url);
    if (src) {
        img.src = src;
        img.hidden = false;
        btn.classList.add('has-photo');
    } else {
        img.removeAttribute('src');
        img.hidden = true;
        btn.classList.remove('has-photo');
    }
}

// Uniform, random 80-bit code shared by guest and account ticket forms.
function newTicketReference() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return 'SUP-' + Array.from(bytes, value => alphabet[value & 31]).join('');
}


// A non-simple header supplements server Origin checks for authenticated mutations.
function apiFetch(input, options = {}) {
    const headers = new Headers(options.headers || {});
    if (!['GET', 'HEAD', 'OPTIONS'].includes(String(options.method || 'GET').toUpperCase())) {
        headers.set('X-CSRF-Protection', '1');
    }
    return fetch(input, Object.assign({}, options, {headers})).then(async response=>{await window.BinaAccess?.handleResponse(response);return response;});
}

async function accountRequest(path, options, loginUrl) {
    const response = await apiFetch(API_BASE_URL + path, {credentials: 'include', ...options});
    if (response.status === 401 || response.status === 403) {
        window.location.href = loginUrl;
        throw new Error('auth');
    }
    const data = await response.json().catch(() => null);
    if (response.ok) return data;
    const detail = data && data.detail;
    const error = new Error(detail?.message || (typeof detail === 'string' ? detail : 'انجام این اقدام ممکن نشد.'));
    error.detail = detail;
    error.code = detail && detail.code;
    throw error;
}
