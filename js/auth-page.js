// File: auth-page.js
// Phone gate and SMS verification for login and registration.

const REGISTER_FIELDS = ['first_name', 'last_name', 'role_title', 'organization'];
const PANELS = ['auth-gate', 'auth-login', 'auth-otp', 'auth-register', 'auth-status', 'auth-done'];

let authStage = 'auth-gate';
let authError = {code:'',reference:''};
const authWaits = new Map();
let currentPhone = '';
let otpPurpose = '';
// Keep the proof only in this page's memory, never in a URL or browser storage.
let otpVerification = null;
let otpFlowVersion = 0;

const captchaSlots = {
    login: { purpose: 'login', id: '', box: 'login-captcha', image: 'login-captcha-image', answer: 'login-captcha-answer' },
    register: { purpose: 'register', id: '', box: 'register-captcha', image: 'register-captcha-image', answer: 'register-captcha-answer' },
};

function captchaSlot(name) { return captchaSlots[name]; }
function clearCaptcha(name) {
    const slot = captchaSlot(name);
    slot.id = '';
    const image = document.getElementById(slot.image);
    if (image) image.removeAttribute('src');
}
async function refreshCaptcha(name, phone) {
    const slot = captchaSlot(name);
    const box = document.getElementById(slot.box);
    const image = document.getElementById(slot.image);
    const answer = document.getElementById(slot.answer);
    if (!slot || !box || !image || !answer) return;
    clearCaptcha(name);
    answer.value = '';
    box.hidden = false;
    setError(slot.answer, '');
    const challenge = await apiJson('/api/auth/captcha', { phone: phone, purpose: slot.purpose });
    if (phone !== currentPhone) return;
    if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge.captcha_id || '')) throw new Error('دریافت کد امنیتی ممکن نشد.');
    slot.id = challenge.captcha_id;
    image.src = `${API_BASE_URL}/api/auth/captcha/${encodeURIComponent(slot.id)}/image?challenge=${encodeURIComponent(slot.id)}`;
}
function readCaptcha(name) {
    const slot = captchaSlot(name);
    const answer = String((document.getElementById(slot.answer) || {}).value || '').trim().toUpperCase();
    return { id: slot.id, answer: answer, valid: !!slot.id && /^[A-Z2-9]{5}$/.test(answer) };
}
function clearOtpVerification() {
    window.smsOtp?.stop();
    otpVerification = null;
    otpFlowVersion += 1;
}

function verificationToken(purpose) {
    if (!otpVerification || otpVerification.phone !== currentPhone || otpVerification.purpose !== purpose) {
        throw new Error('ابتدا کد پیامک را تأیید کنید.');
    }
    return otpVerification.token;
}
let pendingRegister = null;
let resendTimer = 0;
let resendLeft = 0;
const PENDING_REGISTER_KEY = 'bina-pending-register';

function setPendingRegister(values) {
    pendingRegister = values || null;
    try { sessionStorage.removeItem(PENDING_REGISTER_KEY); } catch (e) {}
}

function getPendingRegister() {
    if (pendingRegister && pendingRegister.first_name) return pendingRegister;
    try { sessionStorage.removeItem(PENDING_REGISTER_KEY); } catch (e) {}
    const form = document.getElementById('register-form');
    if (form) {
        const fromForm = readRegisterForm(form);
        if (fromForm.first_name) {
            pendingRegister = fromForm;
            return fromForm;
        }
    }
    return pendingRegister;
}

function setError(name, message) {
    const input = document.getElementById(name);
    const err = document.getElementById('err-' + name);
    if (!err) return;
    if (message) {
        err.hidden = false;
        err.textContent = message;
        if (input) input.setAttribute('aria-invalid', 'true');
    } else {
        err.hidden = true;
        err.textContent = '';
        if (input) input.removeAttribute('aria-invalid');
    }
}

let authPanelVersion = 0;
let authPanelTimer = 0;
let mobileAuthAnimation = null;

function showPanel(id) {
    const version = ++authPanelVersion;
    window.clearTimeout(authPanelTimer);
    if (mobileAuthAnimation) { mobileAuthAnimation.cancel(); mobileAuthAnimation = null; }
    authStage = id;
    updateAuthSupport();
    const apply = () => {
        PANELS.forEach(name => {
            const el = document.getElementById(name);
            if (el) el.hidden = name !== id;
        });
        document.documentElement.classList.toggle('curtain-auth-wide', id === 'auth-register');
    };
    const stage = document.getElementById('entry-auth-stage');
    if (!stage || stage.hidden || !document.documentElement.classList.contains('curtain-auth')) {
        apply();
        return;
    }
    if (window.matchMedia('(max-width: 767px)').matches) {
        apply();
        stage.classList.remove('is-swap');
        if (typeof stage.animate === 'function') mobileAuthAnimation = stage.animate([
            {opacity:0,transform:'translate3d(0,8px,0)'},
            {opacity:1,transform:'translate3d(0,0,0)'}
        ], {duration:180,easing:'ease-out'});
        return;
    }
    stage.classList.add('is-swap');
    authPanelTimer = window.setTimeout(() => {
        if (version !== authPanelVersion) return;
        apply();
        stage.classList.remove('is-swap');
    }, 180);
}

function openCurtainAuth() {
    const stage = document.getElementById('entry-auth-stage');
    const shell = document.getElementById('entry-auth-shell');
    if (!stage || !shell) return;
    // A direct #auth link also needs a homepage entry immediately behind it.
    // Reload and Forward reuse the login entry we already created.
    if (location.hash !== '#auth' || !history.state?.loginPanel) {
        const home = location.pathname + location.search;
        if (location.hash === '#auth') history.replaceState(null, '', home);
        else if (location.hash) history.pushState(null, '', home);
        history.pushState({ loginPanel: true }, '', home + '#auth');
    }
    if (document.documentElement.classList.contains('atlas-view')) window.setAtlasView(false);
    showPanel('auth-gate');
    stage.hidden = false;
    document.documentElement.classList.add('curtain-auth');
    document.querySelector('#entry-view-curtain .entry-scroll').scrollTop = 0;
    preferPortraitOnMobile();
    if (!window.matchMedia('(max-width: 767px)').matches) {
        const phone = document.getElementById('gate-phone');
        window.setTimeout(() => { if (phone) phone.focus(); }, 420);
    }
    window.dispatchEvent(new Event('bina-navigation'));
}

function closeCurtainAuth() {
    ++authPanelVersion;
    window.clearTimeout(authPanelTimer);
    if (mobileAuthAnimation) { mobileAuthAnimation.cancel(); mobileAuthAnimation = null; }
    clearOtpVerification();
    const stage = document.getElementById('entry-auth-stage');
    const home = document.getElementById('entry-launch-home');
    document.documentElement.classList.remove('curtain-auth', 'curtain-auth-wide');
    currentPhone = '';
    otpPurpose = '';
    setPendingRegister(null);
    stopResendTimer();
    setOtpSending(false);
    if (stage) {
        stage.hidden = true;
        stage.classList.remove('is-swap');
    }
    if (home) home.hidden = false;
    PANELS.forEach(name => {
        const el = document.getElementById(name);
        if (el) el.hidden = name !== 'auth-gate';
    });
    if (location.hash === '#auth') {
        if (history.state?.loginPanel) history.back();
        else history.replaceState(null, '', location.pathname + location.search);
    }
    try { sessionStorage.removeItem(AUTH_NEXT_KEY); } catch (e) {}
    window.dispatchEvent(new Event('bina-navigation'));
}

window.openCurtainAuth = openCurtainAuth;
window.closeCurtainAuth = closeCurtainAuth;

function failDetail(data, fallback) {
    if (!data || data.detail == null) return fallback;
    if (typeof data.detail === 'string') return data.detail;
    if (data.detail.message) return data.detail.message;
    return fallback;
}

function finishSignedIn(profile) {
    clearOtpVerification();
    writeBannerProfile(profile);
    const next = takeAuthNext();
    if (next && (next.page === 'explorer' || next.page === 'bubble' || next.page === 'tickets')) {
        window.location.href = hrefForAuthNext(next);
        return;
    }
    if (profile && profile.is_admin) {
        window.location.href = SITE.page('admin.html');
        return;
    }
    if (document.getElementById('entry-auth-shell')) {
        closeCurtainAuth();
        window.dispatchEvent(new Event('bina-session-changed'));
        return;
    }
    window.location.href = SITE.page('index.html');
}

function readRegisterForm(form) {
    const data = Object.fromEntries(new FormData(form).entries());
    return {
        first_name: String(data.first_name || '').trim(),
        last_name: String(data.last_name || '').trim(),
        phone: currentPhone,
        role_title: String(data.role_title || '').trim(),
        organization: String(data.organization || '').trim(),
    };
}

function validateRegister(values) {
    const errors = {};
    if (values.first_name.length < 2) errors.first_name = 'نام را وارد کنید';
    else if (plainTextError(values.first_name)) errors.first_name = plainTextError(values.first_name);
    if (values.last_name.length < 2) errors.last_name = 'نام خانوادگی را وارد کنید';
    else if (plainTextError(values.last_name)) errors.last_name = plainTextError(values.last_name);
    if (!values.role_title) errors.role_title = 'سمت را وارد کنید';
    else if (plainTextError(values.role_title)) errors.role_title = plainTextError(values.role_title);
    if (plainTextError(values.organization)) errors.organization = plainTextError(values.organization);
    return errors;
}

function errorFromRegister(data) {
    const detail = data && data.detail;
    const code = detail && detail.code;
    const message = detail && detail.message;
    if (code === 'closed') return { field: '', text: message || 'ثبت‌نام موقتاً بسته است' };
    if (code === 'pending') return { field: '', text: message || 'برای این شماره یک درخواست در انتظار بررسی است' };
    if (code === 'exists') return { field: '', text: message || 'برای این شماره قبلاً حساب پذیرفته شده است' };
    if (code === 'otp') return { field: '', text: message || 'ابتدا کد پیامک را تأیید کنید' };
    if (code === 'phone') return { field: '', text: message || 'شماره موبایل نامعتبر است' };
    if (code === 'first_name' || code === 'last_name') return { field: code, text: message || 'این فیلد را کامل کنید' };
    if (code === 'role') return { field: 'role_title', text: message || 'سمت را وارد کنید' };
    if (typeof detail === 'string') return { field: '', text: detail };
    return { field: '', text: 'ارسال درخواست ممکن نشد.' };
}

function applyPhone(phone) {
    clearOtpVerification();
    currentPhone = phone;
    const nodes = {
        'login-phone': phone,
        'login-phone-label': phone,
        'register-phone': phone,
        'otp-phone-label': phone,
    };
    Object.keys(nodes).forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (el.tagName === 'INPUT') el.value = nodes[id];
        else el.textContent = nodes[id];
    });
}

function stopResendTimer() {
    window.clearInterval(resendTimer);
    resendTimer = 0;
    resendLeft = 0;
    const btn = document.getElementById('otp-resend');
    if (btn) {
        btn.disabled = false;
        btn.textContent = 'ارسال دوباره';
    }
}

function startResendTimer(seconds) {
    const btn = document.getElementById('otp-resend');
    if (!btn) return;
    stopResendTimer();
    resendLeft = Math.max(0, Number(seconds) || 0);
    const tick = () => {
        if (resendLeft <= 0) {
            stopResendTimer();
            return;
        }
        btn.disabled = true;
        btn.textContent = 'ارسال دوباره (' + resendLeft + ')';
        resendLeft -= 1;
    };
    tick();
    if (resendLeft > 0) resendTimer = window.setInterval(tick, 1000);
}

function setOtpSending(on) {
    const box = document.getElementById('otp-sending');
    const submit = document.getElementById('otp-submit');
    const confirm = document.getElementById('otp-confirm');
    const hint = document.getElementById('otp-resend-wrap');
    if (box) box.hidden = !on;
    if (submit) submit.disabled = on;
    if (confirm) confirm.hidden = on;
    if (hint) hint.style.visibility = on ? 'hidden' : '';
}

function backToGate() {
    clearOtpVerification();
    currentPhone = '';
    otpPurpose = '';
    setPendingRegister(null);
    stopResendTimer();
    setOtpSending(false);
    showPanel('auth-gate');
    const input = document.getElementById('gate-phone');
    if (input) input.focus();
}

function showStatus(title, text) {
    document.getElementById('auth-status-title').textContent = title;
    document.getElementById('auth-status-text').textContent = text;
    showPanel('auth-status');
}

async function apiJson(path, body) {
    const remaining = Math.ceil(((authWaits.get(path) || 0) - Date.now()) / 1000);
    if (remaining > 0) {
        const err = new Error('برای این اقدام ' + remaining + ' ثانیه صبر کنید.');
        showAuthNotice(err.message); throw err;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    let response;
    try {
        response = await (typeof apiFetch === 'function' ? apiFetch : fetch)(`${API_BASE_URL}${path}`, {method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',cache:'no-store',signal:controller.signal,body:JSON.stringify(body)});
    } catch (_) {
        authError = {code:'network',reference:''};
        const err = new Error('ارتباط برقرار نشد. اطلاعات فرم حفظ شده است؛ اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.');
        showAuthNotice(err.message); throw err;
    } finally { window.clearTimeout(timer); }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const err = new Error(failDetail(data, 'اطلاعات فرم را بررسی کنید و دوباره تلاش کنید.'));
        const detail = data && data.detail;
        err.code = detail && detail.code;
        authError = {code:err.code || 'request',reference:response.headers.get('X-Request-ID') || (detail && detail.reference) || ''};
        const seconds = Number(response.headers.get('Retry-After') || (detail && detail.retry_after) || (data && data.retry_after) || 0);
        if (seconds > 0) authWaits.set(path, Date.now() + seconds * 1000);
        showAuthNotice(err.message); throw err;
    }
    return data;
}

async function lookupPhone(phone) {
    const data = await apiJson('/api/auth/gate', { phone: phone });
    return data && data.status;
}

async function completeRegistration(pending) {
    await apiJson('/api/auth/register', {
        first_name: pending.first_name,
        last_name: pending.last_name,
        phone: currentPhone,
        role_title: pending.role_title,
        organization: pending.organization,
        verification_token: verificationToken('register')
    });
    clearOtpVerification();
    setPendingRegister(null);
    showStatus('در انتظار تایید', 'درخواست عضویت شما در انتظار بررسی مدیر است.');
}

async function startOtp(purpose, captcha) {
    clearOtpVerification();
    const flowVersion = otpFlowVersion;
    otpPurpose = purpose;
    const field = document.getElementById('otp-code');
    field.value = '';
    setError('otp-code', '');
    showPanel('auth-otp');
    setOtpSending(true);
    // Focus during the user gesture, before a fast SMS can reach the keyboard.
    field.focus({preventScroll: true});
    window.smsOtp?.listen(field, code => {
        field.value = code;
        field.dispatchEvent(new Event('input', {bubbles:true}));
    });
    try {
        const data = await apiJson('/api/auth/otp/send', {
            phone: currentPhone, purpose, captcha_id: captcha.id, captcha_answer: captcha.answer
        });
        if (flowVersion !== otpFlowVersion) return;
        setOtpSending(false);
        startResendTimer((data && data.resend_seconds) || 60);
    } catch (err) {
        if (flowVersion !== otpFlowVersion) return;
        window.smsOtp?.stop();
        setOtpSending(false);
        throw err;
    }
}
function initAuthMobileFieldVisibility() {
    const stage = document.getElementById('entry-auth-stage');
    const curtain = document.getElementById('entry-view-curtain');
    const scroller = curtain?.querySelector('.entry-scroll');
    if (!stage || !scroller) return;
    const mobile = window.matchMedia('(max-width: 767px)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const viewport = window.visualViewport;
    let frame = 0, lastTime = 0, width = 0, height = 0;
    function adjust(time) {
        frame = 0;
        if (!mobile.matches || stage.hidden || (viewport && viewport.scale > 1.05)) return;
        // Keep the landscape at its full size while the keyboard shortens the curtain.
        if (width !== window.innerWidth || window.innerHeight > height) {
            width = window.innerWidth;
            height = window.innerHeight;
            curtain.style.setProperty('--auth-backdrop-height', height + 'px');
        }
        const input = document.activeElement;
        if (!stage.contains(input) || !input.matches('input, textarea, select')) return;
        const viewportTop = viewport ? viewport.offsetTop : 0;
        const viewportBottom = viewportTop + (viewport ? viewport.height : window.innerHeight);
        const area = scroller.getBoundingClientRect();
        const bounds = input.getBoundingClientRect();
        const top = Math.max(viewportTop, area.top) + 12;
        const bottom = Math.min(viewportBottom, area.bottom) - 16;
        if (bottom <= top || bounds.bottom <= bounds.top) return;
        const delta = bounds.top < top ? bounds.top - top : bounds.bottom > bottom ? bounds.bottom - bottom : 0;
        if (Math.abs(delta) <= 1) return;
        const elapsed = Math.min(time - lastTime, 32);
        lastTime = time;
        const step = reduced.matches ? Math.abs(delta) : Math.max(1, Math.abs(delta) * (1 - Math.exp(-elapsed / 60)));
        const previous = scroller.scrollTop;
        scroller.scrollTop = previous + Math.sign(delta) * step;
        if (!reduced.matches && scroller.scrollTop !== previous) frame = requestAnimationFrame(adjust);
    }
    function schedule() {
        if (frame || stage.hidden || !mobile.matches) return;
        lastTime = performance.now() - 16;
        frame = requestAnimationFrame(adjust);
    }
    stage.addEventListener('focusin', schedule);
    window.addEventListener('bina-navigation', schedule);
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    if (window.ResizeObserver) new ResizeObserver(schedule).observe(scroller);
}

function preferPortraitOnMobile() {
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    const orientation = window.screen && window.screen.orientation;
    if (orientation && typeof orientation.lock === 'function') orientation.lock('portrait').catch(() => {});
}
onReady(() => {
    const gateForm = document.getElementById('gate-form');
    const gateSubmit = document.getElementById('gate-submit');
    const gatePhone = document.getElementById('gate-phone');
    if (!gateForm || !gatePhone) return;
    initAuthSupport();
    initAuthMobileFieldVisibility();
    document.querySelectorAll('[data-captcha-refresh]').forEach(button => {
        button.addEventListener('click', async () => {
            const name = button.getAttribute('data-captcha-refresh');
            try { await refreshCaptcha(name, currentPhone || digitsOnlyPhone(gatePhone.value)); }
            catch (err) { showAuthNotice(err.message || 'دریافت کد امنیتی ممکن نشد.'); }
        });
    });
    const loginRefresh = document.getElementById('login-captcha-refresh');
    if (loginRefresh) loginRefresh.addEventListener('click', async () => {
        try { await refreshCaptcha('login', currentPhone); }
        catch (err) { showAuthNotice(err.message || 'دریافت کد امنیتی ممکن نشد.'); }
    });
    bindPhoneInput(gatePhone);
    const otpInput = document.getElementById('otp-code');
    const cells = document.querySelectorAll('#otp-form .otp-cells > span');
    function highlightDigit() {
        const current = Math.min(otpInput.selectionStart, cells.length - 1);
        cells.forEach((cell, index) => cell.classList.toggle('is-current', index === current));
    }
    for (const event of ['focus', 'selectionchange', 'click', 'keyup']) {
        otpInput.addEventListener(event, highlightDigit);
    }
    function syncOtp(event) {
        // Some keyboards insert the entire suggestion after a partial entry.
        const inserted = normalizeOtpCode(event.data);
        const code = inserted.length === 6 ? inserted : normalizeOtpCode(otpInput.value);
        if (otpInput.value !== code) otpInput.value = code;
        highlightDigit();
        setError('otp-code', '');
    }
    otpInput.addEventListener('input', syncOtp);
    otpInput.addEventListener('change', syncOtp);
    otpInput.addEventListener('paste', event => {
        const text = event.clipboardData?.getData('text');
        if (!text) return;
        const code = normalizeOtpCode(text);
        if (code.length !== 6) return;
        event.preventDefault();
        otpInput.value = code;
        otpInput.dispatchEvent(new Event('input', {bubbles:true}));
    });
    REGISTER_FIELDS.forEach(id => {
        quietMobileField(document.getElementById(id));
    });

    const openBtn = document.getElementById('btn-open-login');
    if (openBtn && document.getElementById('entry-auth-shell')) {
        openBtn.addEventListener('click', event => {
            event.preventDefault();
            openCurtainAuth();
        });
    }
    if (window.location.hash === '#auth' && !readBannerProfile()) openCurtainAuth();
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (!document.documentElement.classList.contains('curtain-auth')) return;
        const gate = document.getElementById('auth-gate');
        if (gate && !gate.hidden) closeCurtainAuth();
    });

    document.querySelectorAll('[data-auth-back]').forEach(btn => {
        btn.addEventListener('click', backToGate);
    });
    const gateClose = document.getElementById('auth-gate-close');
    if (gateClose) gateClose.addEventListener('click', closeCurtainAuth);

    gateForm.addEventListener('submit', async event => {
        event.preventDefault();
        setError('gate-phone', '');
        const phone = digitsOnlyPhone(gatePhone.value);
        if (!/^09\d{9}$/.test(phone)) { setError('gate-phone', 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.'); gatePhone.focus(); return; }
        gateSubmit.disabled = true;
        try {
            const status = await lookupPhone(phone);
            applyPhone(phone);
            if (status === 'login') {
                showPanel('auth-login');
                await refreshCaptcha('login', phone);
                document.getElementById('login-captcha-answer').focus();
                return;
            }
            if (status === 'register') { setPendingRegister(null); showPanel('auth-register'); void refreshCaptcha('register', phone).catch(err => showAuthNotice(err.message || 'دریافت کد امنیتی ممکن نشد.')); document.getElementById('first_name').focus(); return; }
            if (status === 'inactive') { authError = {code:'inactive',reference:''}; showStatus('حساب غیرفعال است', 'این حساب وجود دارد اما غیرفعال است. برای بررسی وضعیت و درخواست فعال‌سازی، تیکت پشتیبانی ثبت کنید.'); return; }
            if (status === 'support-required') { authError = {code:'account-review',reference:''}; showStatus('نیاز به بررسی حساب', 'درخواست شما پذیرفته شده اما حساب قابل ورود پیدا نشد. تیکت ثبت کنید تا وضعیت بررسی شود.'); return; }
            if (status === 'pending') { authError = {code:'pending',reference:''}; showStatus('در انتظار تایید', 'درخواست عضویت شما در انتظار بررسی مدیر است.'); return; }
            if (status === 'rejected') { authError = {code:'rejected',reference:''}; showStatus('درخواست پذیرفته نشد', 'درخواست عضویت شما پذیرفته نشده است. برای دریافت توضیح یا درخواست بررسی دوباره، تیکت پشتیبانی ثبت کنید.'); return; }
            if (status === 'closed') { authError = {code:'closed',reference:''}; showStatus('ثبت‌نام بسته است', 'ثبت‌نام عمومی فعلاً متوقف شده است.'); return; }
            setError('gate-phone', 'بررسی شماره ممکن نشد.');
        } catch (err) {
            setError('gate-phone', err.message || 'بررسی شماره ممکن نشد.');
        } finally { gateSubmit.disabled = false; }
    });
    document.getElementById('login-form').addEventListener('submit', async event => {
        event.preventDefault();
        const captcha = readCaptcha('login');
        if (!captcha.valid) { setError('login-captcha-answer', 'کد امنیتی پنج‌نویسه را وارد کنید.'); document.getElementById('login-captcha-answer').focus(); return; }
        const submit = document.getElementById('login-submit'); submit.disabled = true;
        try {
            await startOtp('login', captcha);
            clearCaptcha('login');
        } catch (err) {
            if (otpPurpose !== 'login') return;
            showPanel('auth-login');
            showAuthNotice(err.message || 'ارسال کد ورود ممکن نشد.');
            try { await refreshCaptcha('login', currentPhone); }
            catch (refreshError) { showAuthNotice(refreshError.message); }
        }
        finally { submit.disabled = false; }
    });
    document.getElementById('otp-form').addEventListener('submit', async event => {
        event.preventDefault();
        if (document.getElementById('otp-submit').disabled) return;
        setError('otp-code', '');
        const code = normalizeOtpCode(otpInput.value);
        if (code.length !== 6) {
            setError('otp-code', 'کد باید ۶ رقم باشد.');
            otpInput.focus({preventScroll:true});
            return;
        }
        const submit = document.getElementById('otp-submit');
        window.smsOtp?.stop();
        submit.disabled = true;
        const flowVersion = otpFlowVersion;
        const phone = currentPhone;
        const purpose = otpPurpose;
        try {
            if (!otpVerification) {
                const verified = await apiJson('/api/auth/otp/verify', {
                    phone: phone,
                    purpose: purpose,
                    code: code
                });
                if (flowVersion !== otpFlowVersion) return;
                if (!verified || !/^[A-Za-z0-9_-]{43}$/.test(verified.verification_token || '')) {
                    throw new Error('تأیید شماره ممکن نشد. دوباره کد بگیرید.');
                }
                otpVerification = { phone: phone, purpose: purpose, token: verified.verification_token };
            }
            if (otpPurpose === 'register') {
                const pending = getPendingRegister();
                if (!pending || !pending.first_name) {
                    showPanel('auth-register');
                    document.getElementById('first_name').focus();
                    return;
                }
                await completeRegistration(pending);
                return;
            }
            const profile = await apiJson('/api/auth/login', {
                phone, verification_token: verificationToken('login')
            });
            if (flowVersion === otpFlowVersion) finishSignedIn(profile);
        } catch (err) {
            if (flowVersion !== otpFlowVersion) return;
            if (err.code === 'otp') clearOtpVerification();
            setError('otp-code', err.message || 'کد نامعتبر است.');
        } finally {
            submit.disabled = false;
        }
    });

    document.getElementById('otp-resend').addEventListener('click', async () => {
        const btn = document.getElementById('otp-resend');
        if (btn.disabled) return;
        const captchaName = otpPurpose;
        clearOtpVerification();
        showPanel(captchaName === 'login' ? 'auth-login' : 'auth-register');
        try {
            await refreshCaptcha(captchaName, currentPhone);
            document.getElementById(captchaSlot(captchaName).answer).focus();
        } catch (err) { showAuthNotice(err.message || 'دریافت کد امنیتی ممکن نشد.'); }
    });

    const registerSubmit = document.getElementById('register-submit');
    document.getElementById('register-form').addEventListener('submit', async event => {
        event.preventDefault();
        if (registerSubmit.disabled || authStage !== 'auth-register') return;
        REGISTER_FIELDS.forEach(name => setError(name, ''));
        setError('register-captcha-answer', '');
        const form = event.currentTarget;
        const values = readRegisterForm(form);
        const errors = validateRegister(values);
        const names = Object.keys(errors);
        if (names.length) {
            names.forEach(name => setError(name, errors[name]));
            document.getElementById(names[0]).focus();
            return;
        }
        const captcha = readCaptcha('register');
        if (!captcha.valid) { setError('register-captcha-answer', 'کد امنیتی پنج‌نویسه را وارد کنید.'); document.getElementById('register-captcha-answer').focus(); return; }
        registerSubmit.disabled = true;
        try {
            setPendingRegister(values);
            if (otpVerification && otpVerification.phone === currentPhone && otpVerification.purpose === 'register') {
                await completeRegistration(values);
            } else {
                await startOtp('register', captcha);
                clearCaptcha('register');
            }
        } catch (err) {
            setPendingRegister(null);
            if (err.code === 'otp') clearOtpVerification();
            if (authStage === 'auth-otp') {
                showPanel('auth-register');
                try { await refreshCaptcha('register', currentPhone); }
                catch (refreshError) { showAuthNotice(refreshError.message); }
            }
            const mapped = errorFromRegister({ detail: { code: err.code, message: err.message } });
            if (mapped.field) setError(mapped.field, mapped.text);
            else showAuthNotice(mapped.text);
        } finally {
            registerSubmit.disabled = false;
        }
    });
    document.getElementById('register-unavailable')?.remove();
    registerSubmit.disabled = false;
});

// Persistent guidance remains visible until the next submission or explicit dismissal.
function updateAuthSupport() {
    const params = new URLSearchParams({stage:authStage});
    if (authError.code) params.set('error_code',authError.code);
    if (authError.reference) params.set('error_reference',authError.reference);
    document.querySelectorAll('[data-auth-support]').forEach(link => { link.href = SITE.page('support.html') + '?' + params; });
}
function showAuthNotice(message) {
    document.querySelectorAll('[data-auth-feedback]').forEach(box => {
        box.hidden = false;
        box.querySelector('[data-auth-message]').textContent = message;
        box.querySelector('[data-auth-reference]').textContent = authError.reference ? 'کد پیگیری خطا: ' + authError.reference : '';
    });
    updateAuthSupport();
}
function initAuthSupport() {
    try { sessionStorage.removeItem(PENDING_REGISTER_KEY); } catch (_) {}
    document.querySelectorAll('[data-auth-dismiss]').forEach(button => button.addEventListener('click', () => {
        document.querySelectorAll('[data-auth-feedback]').forEach(box => { box.hidden = true; });
    }));
    PANELS.forEach(id => {
        const panel = document.getElementById(id);
        const form = panel && panel.querySelector('form');
        if (form) form.addEventListener('submit', () => {
            authError = {code:'',reference:''};
            document.querySelectorAll('[data-auth-feedback]').forEach(box => { box.hidden = true; });
            updateAuthSupport();
        }, true);
    });
    window.setInterval(() => {
        const remaining = Math.max(0,...Array.from(authWaits.values(), until => Math.ceil((until-Date.now())/1000)));
        document.querySelectorAll('[data-auth-wait]').forEach(line => { line.textContent = remaining ? 'محدودیت موقت برخی اقدامات: ' + remaining + ' ثانیه. برای درخواست کمک می‌توانید تیکت ثبت کنید.' : ''; });
    },1000);
    updateAuthSupport();
}
