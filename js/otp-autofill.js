// One real input per form. Filling never submits the code.
window.smsOtp = (() => {
    let revision = 0;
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

    function cancelPaste() {
        revision++;
    }

    function fill(field, code) {
        field.value = code;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function bind(field, pasteButton, report) {
        function sync(event) {
            if (event.isComposing) return;
            cancelPaste();
            // A keyboard suggestion may append the entire code to a partial entry.
            const raw = clean(field.value);
            const fullCode = extract(event.data) || extract(raw);
            const digits = raw.replace(/\D/g, '');
            // A seventh keystroke is different from an entire phone number
            // or an ambiguous message inserted in one operation.
            const overflow = !fullCode && digits.length > 6 && clean(event.data).length !== 1;
            const code = fullCode || (overflow ? '' : digits.slice(0, 6));
            if (field.value !== code) field.value = code;
            report(overflow ? invalidPaste : '');
        }
        // Some keyboards supply the full suggestion only before replacement.
        // Leave composition and non-cancelable autofill to the input handler.
        field.addEventListener('beforeinput', event => {
            if (event.isComposing || !event.cancelable || event.inputType !== 'insertReplacementText') return;
            const code = extract(event.data);
            if (!code) return;
            event.preventDefault();
            fill(field, code);
        });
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
        if (!pasteButton || !navigator.clipboard?.readText) return;
        pasteButton.hidden = false;
        pasteButton.addEventListener('click', async () => {
            const request = ++revision;
            const initial = field.value;
            const current = () => request === revision && field.value === initial && !field.disabled;
            let code;
            try {
                code = extract(await navigator.clipboard.readText());
            } catch {
                if (current()) report('روی کادر کد نگه دارید و «جای‌گذاری» را انتخاب کنید.');
                return;
            }
            if (!current()) return;
            if (code) fill(field, code);
            else report(invalidPaste);
        });
    }

    window.addEventListener('pagehide', cancelPaste);
    return { bind, cancelPaste, extract };
})();
