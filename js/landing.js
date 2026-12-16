// Shared by the homepage and the Explorer catalog. Results are built only
// from the public Atlas or the catalog returned for this session.
window.landingSearch = (() => {
    const menu = document.getElementById('home-menu');
    const nav = document.getElementById('home-nav');
    const form = document.getElementById('home-search');
    const input = document.getElementById('home-query');
    const results = document.getElementById('home-results');
    let items = [];
    let choose;

    function setMenu(open) {
        menu.setAttribute('aria-expanded', String(open));
        nav.classList.toggle('open', open);
    }
    function dismiss() {
        results.hidden = true;
        results.replaceChildren();
    }
    function normalize(text) {
        return text.replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\s]+/g,'').toLowerCase();
    }
    function suggest() {
        dismiss();
        const key = normalize(input.value);
        if (!key) return;
        const matches = items.map(item => ({ item, pos:normalize(item.name).indexOf(key) }))
            .filter(match => match.pos >= 0).sort((a,b) => a.pos - b.pos || a.item.name.length - b.item.name.length);
        if (!matches.length) results.textContent = 'نتیجه‌ای یافت نشد.';
        for (const {item} of matches.slice(0,10)) {
            const row = document.createElement(item.href ? 'a' : 'button');
            const type = document.createElement('span');
            type.textContent = item.type;
            row.append(type, item.name);
            if (item.href) row.href = item.href;
            else {
                row.type = 'button';
                row.onclick = () => {
                    input.value = item.name;
                    dismiss();
                    choose(item);
                };
            }
            results.append(row);
        }
        results.hidden = false;
    }

    menu.onclick = () => setMenu(!nav.classList.contains('open'));
    document.addEventListener('click', event => {
        if (!menu.contains(event.target)) setMenu(false);
        if (!form.contains(event.target)) dismiss();
    });
    document.addEventListener('focusin', event => {
        if (!menu.contains(event.target) && !nav.contains(event.target)) setMenu(false);
        if (!form.contains(event.target)) dismiss();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (nav.classList.contains('open')) {
            setMenu(false);
            menu.focus();
        }
        if (!results.hidden) {
            input.focus();
            dismiss();
            event.preventDefault();
        }
    });
    input.oninput = suggest;
    input.onfocus = () => { if (results.hidden) suggest(); };
    form.onsubmit = event => {
        event.preventDefault();
        if (!input.value) input.focus();
        else if (results.hidden) suggest();
        else results.firstElementChild?.click();
    };
    form.onkeydown = event => {
        if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        if (results.hidden) suggest();
        const current = event.target.closest('#home-results > *');
        const next = event.key === 'ArrowDown'
            ? (current ? current.nextElementSibling : results.firstElementChild)
            : (current ? current.previousElementSibling : results.lastElementChild);
        (next || input).focus();
    };
    return {
        update(list, onChoose) {
            items = list;
            choose = onChoose;
            dismiss();
            if (document.activeElement === input) suggest();
        },
        reset() { input.value = ''; dismiss(); setMenu(false); }
    };
})();
