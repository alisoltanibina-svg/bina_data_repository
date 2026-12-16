// Shared top banner markup. Pages keep an empty #top-banner[data-page] and this fills it.
(function renderTopBanner() {
    const root = document.getElementById('top-banner');
    if (!root) return;

    const page = root.getAttribute('data-page') || '';
    const hashAtlas = window.location.hash === '#atlas';
    let explorerHref = SITE.page('explorer.html');
    if (page === 'index') {
        explorerHref = hashAtlas ? SITE.page('explorer.html?source=atlas') : SITE.page('explorer.html?source=start');
    }

    const home = SITE.page('index.html');
    root.innerHTML = `
        <button id="home-menu" type="button" aria-expanded="false" aria-controls="home-nav" aria-label="فهرست">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h18M3 12h18M3 19h18"/></svg>
        </button>
        <a class="institution" href="${home}" aria-label="مرکز رصد بینا، صفحه اصلی">
            <img id="logo-img" width="504" height="164" src="${SITE.asset('images/logo-header.webp')}" alt="مرکز رصد بینا">
        </a>
        <nav id="home-nav" aria-label="ناوبری اصلی">
            <a href="${home}" data-nav="home">صفحه اصلی</a>
            <a href="${home}#atlas" id="btn-atlas" data-nav="atlas">اطلس شاخص‌ها</a>
            <a href="${explorerHref}" id="btn-explorer" data-nav="explorer">کاوشگر</a>
            <a href="${home}#findings" data-nav="findings">یافته‌های تحلیلی</a>
            <a href="${SITE.page('support.html')}" data-nav="support">پشتیبانی</a>
            <a href="https://www.rasadbina.ir/about-us/">درباره ما</a>
        </nav>` +
        '<div class="banner-left">' +
            '<div class="user-box">' +
                '<div class="user-menu">' +
                    '<button type="button" class="user-circle" id="user-menu-btn" aria-haspopup="true" aria-expanded="false" aria-controls="user-menu-dropdown" title="حساب کاربری">' +
                        '<img id="user-avatar-img" alt="" hidden>' +
                        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                            '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>' +
                            '<circle cx="12" cy="7" r="4"></circle>' +
                        '</svg>' +
                    '</button>' +
                    '<div class="user-menu-dropdown" id="user-menu-dropdown" hidden>' +
                        '<a href="' + SITE.page('profile.html') + '" class="user-menu-link' + (page === 'profile' && window.location.hash !== '#password' ? ' is-current' : '') + '" id="btn-profile">حساب من</a>' +
                        '<a href="' + SITE.page('contributions.html') + '" class="user-menu-link' + (page === 'contributions' ? ' is-current' : '') + '" id="btn-my-contributions"' + (page === 'contributions' ? ' aria-current="page"' : '') + '>مشارکت‌های من</a>' +
                        '<a href="' + SITE.page('tickets.html') + '" class="user-menu-link' + (page === 'tickets' ? ' is-current' : '') + '" id="btn-my-tickets">تیکت‌های من</a>' +
                        '<a href="' + SITE.page('profile.html') + '#password" class="user-menu-link' + (page === 'profile' && window.location.hash === '#password' ? ' is-current' : '') + '" id="btn-password">تغییر رمز عبور</a>' +
                        '<a href="' + SITE.page('admin.html') + '" class="user-menu-link' + (page === 'admin' ? ' is-current' : '') + '" id="btn-admin-panel" hidden>پنل مدیریت</a>' +
                        '<button type="button" class="user-exit-btn" id="btn-logout">' +
                            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                                '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>' +
                                '<polyline points="16 17 21 12 16 7"></polyline>' +
                                '<line x1="21" y1="12" x2="9" y2="12"></line>' +
                            '</svg>' +
                            '<span>خروج</span>' +
                        '</button>' +
                    '</div>' +
                '</div>' +
                '<a href="' + SITE.page('index.html') + '#auth" class="banner-auth-btn" id="btn-open-login"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0116 0Z"/></svg>ورود</a>' +
                '<div class="user-texts" id="user-texts" hidden>' +
                    '<a class="user-name" id="btn-open-profile" href="' + SITE.page('profile.html') + '"></a>' +
                    '<div class="user-role"></div>' +
                '</div>' +
            '</div>' +
        '</div>';

    const menu = root.querySelector('#home-menu');
    const nav = root.querySelector('#home-nav');
    const accountLinks = [];
    if (['profile','tickets','contributions'].includes(page)) {
        const accountNav = document.createElement('nav');
        accountNav.className = 'account-sections';
        accountNav.setAttribute('aria-label','بخش‌های حساب کاربری');
        for (const id of ['btn-profile','btn-password','btn-my-tickets','btn-my-contributions']) {
            const original = root.querySelector('#' + id);
            const link = original.cloneNode(true);
            accountLinks.push({original,link});
            link.removeAttribute('id');
            link.removeAttribute('class');
            accountNav.append(link);
        }
        root.after(accountNav);
    }
    function setMenu(open) {
        menu.setAttribute('aria-expanded', String(open));
        nav.classList.toggle('open', open);
    }
    function syncNavigation() {
        let active = page;
        if (page === 'index') {
            active = location.hash === '#auth' ? '' : location.hash === '#atlas' ? 'atlas' : location.hash === '#findings' ? 'findings' : 'home';
        } else if (page === 'tickets') active = 'support';
        for (const link of nav.querySelectorAll('[data-nav]')) {
            if (link.dataset.nav === active) link.setAttribute('aria-current','page');
            else link.removeAttribute('aria-current');
        }
        for (const {original,link} of accountLinks) {
            const current = link.pathname === location.pathname &&
                (page !== 'profile' || (link.hash === '#password') === (location.hash === '#password'));
            for (const item of [original,link]) {
                if (current) item.setAttribute('aria-current','page');
                else item.removeAttribute('aria-current');
            }
        }
        setMenu(false);
    }
    menu.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
    document.addEventListener('click', event => {
        if (!menu.contains(event.target)) setMenu(false);
    }, true);
    document.addEventListener('focusin', event => {
        if (!menu.contains(event.target) && !nav.contains(event.target)) setMenu(false);
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && nav.classList.contains('open')) {
            setMenu(false);
            menu.focus();
        }
    });
    window.addEventListener('bina-session-ready', event => {
        nav.querySelector('[data-nav="support"]').href = SITE.page(event.detail ? 'tickets.html' : 'support.html');
    });
    window.addEventListener('pageshow', syncNavigation);
    window.addEventListener('hashchange', syncNavigation);
    window.addEventListener('bina-navigation', syncNavigation);
    window.matchMedia('(max-width: 900px)').addEventListener('change', () => setMenu(false));
    syncNavigation();
})();
