// Start listening before requesting the SMS. Filling never submits the form.
window.smsOtp = (() => {
    let active;
    function stop() {
        active?.abort();
        active = null;
    }
    async function listen(field, fill) {
        stop();
        if (!window.isSecureContext || !window.OTPCredential || !navigator.credentials?.get) return;
        const controller = new AbortController();
        active = controller;
        const timeout = setTimeout(() => controller.abort(), 90000);
        const complete = () => /^[0-9۰-۹٠-٩]{6}$/.test(field.value);
        const edited = () => { if (complete()) controller.abort(); };
        field.addEventListener('input', edited);
        try {
            const result = await navigator.credentials.get({
                otp: { transport: ['sms'] }, signal: controller.signal
            });
            const code = String(result?.code || '')
                .replace(/[\s\u200c-\u200f\u202a-\u202e]/g, '')
                .replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));
            if (!controller.signal.aborted && !complete() && /^[0-9]{6}$/.test(code)) {
                fill(code);
            }
        } catch {
            // Permission denial and timeouts leave native suggestions and typing available.
        } finally {
            clearTimeout(timeout);
            field.removeEventListener('input', edited);
            if (active === controller) active = null;
        }
    }
    window.addEventListener('pagehide', stop);
    return { listen, stop };
})();
