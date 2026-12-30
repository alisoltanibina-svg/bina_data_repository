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
        const edited = () => controller.abort();
        field.form.addEventListener('input', edited);
        field.form.addEventListener('paste', edited);
        try {
            const result = await navigator.credentials.get({
                otp: { transport: ['sms'] }, signal: controller.signal
            });
            if (!controller.signal.aborted && !field.value && /^[0-9]{6}$/.test(result?.code)) {
                fill(result.code);
            }
        } catch {
            // Permission denial and timeouts leave native suggestions and typing available.
        } finally {
            clearTimeout(timeout);
            field.form.removeEventListener('input', edited);
            field.form.removeEventListener('paste', edited);
            if (active === controller) active = null;
        }
    }
    window.addEventListener('pagehide', stop);
    return { listen, stop };
})();
