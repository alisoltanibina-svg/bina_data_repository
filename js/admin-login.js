// Same-origin administrator recovery entry, available during maintenance.
(() => {
    const form = document.getElementById('admin-login');
    const refresh = document.getElementById('captcha-refresh');
    const submit = document.getElementById('login-submit');
    const error = document.getElementById('login-error');
    const image = document.getElementById('captcha-image');
    const otp = form.elements.code;
    window.smsOtp?.bind(otp, document.getElementById('otp-paste'), message => { error.textContent = message; });
    let captchaId = '';
    const phone = () => form.elements.phone.value.trim().replace(/[۰-۹٠-٩]/g, digit => {
        const code = digit.charCodeAt(0);
        return String(code >= 1776 ? code - 1776 : code - 1632);
    });
    async function post(path, body) {
        const response = await fetch(path, {
            method: 'POST', credentials: 'include', cache: 'no-store',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Protection': '1' },
            body: JSON.stringify(body)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail?.message || data.detail || 'ورود ممکن نشد.');
        return data;
    }
    function clearCaptcha() {
        captchaId = '';
        submit.disabled = true;
        image.hidden = true;
        form.elements.captcha_answer.value = '';
    }
    function showOtp(active) {
        if (!active) {
            window.smsOtp?.cancelPaste();
            otp.value = '';
        }
        otp.disabled = !active;
        form.elements.captcha_answer.disabled = active;
        document.getElementById('otp-field').hidden = !active;
        document.getElementById('captcha-field').hidden = active;
        refresh.textContent = active ? 'دریافت دوباره کد امنیتی' : 'دریافت کد امنیتی';
        submit.textContent = active ? 'ورود به پنل مدیریت' : 'ارسال کد ورود';
        clearCaptcha();
        submit.disabled = !active;
    }
    form.elements.phone.addEventListener('input', () => showOtp(false));
    refresh.addEventListener('click', async () => {
        showOtp(false);
        error.textContent = '';
        form.elements.phone.readOnly = refresh.disabled = true;
        try {
            const data = await post('/api/auth/captcha', { phone: phone(), purpose: 'login' });
            captchaId = data.captcha_id;
            image.src = '/api/auth/captcha/' + encodeURIComponent(captchaId) + '/image';
            image.hidden = false;
            submit.disabled = false;
        } catch (err) { error.textContent = err.message; }
        finally { form.elements.phone.readOnly = refresh.disabled = false; }
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        form.elements.phone.readOnly = refresh.disabled = true;
        error.textContent = '';
        const sending = otp.disabled;
        try {
            const number = phone();
            if (sending) {
                const request = {
                    phone: number, purpose: 'login', captcha_id: captchaId,
                    captcha_answer: form.elements.captcha_answer.value.trim()
                };
                showOtp(true);
                submit.disabled = true;
                otp.focus();
                await post('/api/auth/otp/send', request);
                submit.disabled = false;
                return;
            }
            const code = window.smsOtp?.extract(otp.value) ?? otp.value.trim();
            if (code.length !== 6) throw new Error('کد باید ۶ رقم باشد.');
            window.smsOtp?.cancelPaste();
            const verified = await post('/api/auth/otp/verify', {
                phone: number, purpose: 'login', code
            });
            const profile = await post('/api/auth/login', {
                phone: number, verification_token: verified.verification_token
            });
            if (!profile.is_admin) throw new Error('این بخش فقط برای مدیر است.');
            location.replace('/html/admin.html');
        } catch (err) {
            error.textContent = err.message;
            if (sending) showOtp(false);
            else {
                submit.disabled = false;
                otp.select();
            }
        } finally { form.elements.phone.readOnly = refresh.disabled = false; }
    });
})();
