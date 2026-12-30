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
        const edited = () => { if (field.value) controller.abort(); };
        field.addEventListener('input', edited);
        try {
            const result = await navigator.credentials.get({
                otp: { transport: ['sms'] }, signal: controller.signal
            });
            const code = String(result?.code || '').trim().replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));
            if (!controller.signal.aborted && !field.value && /^[0-9]{6}$/.test(code)) {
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
