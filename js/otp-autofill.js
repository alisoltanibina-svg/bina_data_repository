// One real input per form. Filling never submits the code.
window.smsOtp = (() => {
    const invalidPaste = 'کد شش‌رقمی پیدا نشد. فقط کد پیامک را کپی کنید.';

    function clean(text) {
        return String(text ?? '').replace(/[۰-۹٠-٩]/g, d => String(d.charCodeAt(0) & 15))
            .replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
    }

    // Keep the six-digit token separate from the provider's لغو11 footer.
    function extract(text) {
        const value = clean(text);
        const compact = value.replace(/[\s-]/g, '');
        if (/^\d{6}$/.test(compact)) return compact;
        const codes = new Set((value.match(/\d+/g) || []).filter(n => n.length === 6));
        return codes.size === 1 ? codes.values().next().value : '';
    }

    function fill(field, code) {
        field.value = code;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function bind(field, report) {
        let partial = '';
        function sync(event) {
            if (event.isComposing) return;
            // Let the keyboard commit first. A replacement can append to a
            // partial entry even when the browser omits InputEvent.data.
            const raw = clean(field.value);
            const appended = event.inputType === 'insertReplacementText' && !event.data
                && partial && raw.startsWith(partial) ? raw.slice(partial.length) : '';
            const fullCode = extract(event.data) || extract(raw) || (/^\d{6}$/.test(appended) ? appended : '');
            const digits = raw.replace(/\D/g, '');
            // A seventh keystroke is different from an entire phone number
            // or an ambiguous message inserted in one operation.
            const overflow = !fullCode && digits.length > 6 && clean(event.data).length !== 1;
            const code = fullCode || (overflow ? '' : digits.slice(0, 6));
            if (field.value !== code) field.value = code;
            partial = code.length < 6 ? code : '';
            report(overflow ? invalidPaste : '');
        }
        field.addEventListener('blur', () => { partial = ''; });
        for (const type of ['input', 'change', 'compositionend']) field.addEventListener(type, sync);
        field.addEventListener('paste', event => {
            const text = event.clipboardData?.getData('text');
            if (!text) return;
            const code = extract(text);
            if (!code && /^\d{1,5}$/.test(clean(text))) return;
            event.preventDefault();
            if (code) fill(field, code);
            else report(invalidPaste);
        });
        window.addEventListener('pagehide', () => { partial = field.value = ''; });
    }

    return { bind, extract };
})();
