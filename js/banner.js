// Shared top banner markup. Pages keep an empty #top-banner[data-page] and this fills it.
(function renderTopBanner() {
    const root = document.getElementById('top-banner');
    if (!root) return;

    const page = root.getAttribute('data-page') || '';
    const home = SITE.page('index.html');
    const products = [
        { key:'explorer', title:'مجموعه داده ها', icon:'stats.webp', description:'کاوش در نماگرها و آمارنامه‌های کشور و استان‌ها', path:'explorer.html?source=start' },
        { key:'surveys', title:'پیمایش‌های ملی', icon:'surveys.webp', description:'بررسی پرسش‌ها و توزیع پاسخ‌ها در پیمایش‌های ملی' },
        { key:'locations', title:'ظرفیت‌ها و امکانات', icon:'poi.webp', description:'مشاهده پراکندگی مراکز فرهنگی و اجتماعی روی نقشه' },
        { key:'actors', title:'کنشگران و ذی‌نفعان', icon:'actors.webp', description:'آشنایی با افراد و نهادهای فعال در حوزه فرهنگ و جامعه', soon:true }
    ];
    function productLinks(cards) {
        return products.map(({key, title, icon, description, soon, path}) => {
            const tag = soon ? 'div' : 'a';
            const attrs = soon ? 'aria-disabled="true"' : `href="${SITE.page(path || 'explorer.html?module=' + key)}"`;
            const current = !cards && location.pathname.endsWith('/' + key + '.html');
            return `<${tag} data-product="${key}" ${attrs} ${current ? 'aria-current="page"' : ''}>
                <img src="${SITE.asset('images/' + icon)}" alt="">
                <span>${title}${cards ? '<small>' + description + '</small>' : ''}</span>
                ${soon ? '<span class="product-soon">به‌زودی</span>' : cards ? '<span aria-hidden="true">←</span>' : ''}
            </${tag}>`;
        }).join('');
    }
    const strip = document.getElementById('home-products');
    if (strip) strip.innerHTML = productLinks(true);
    root.innerHTML = `
        <button id="home-menu" type="button" aria-expanded="false" aria-controls="home-nav" aria-label="فهرست">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h18M3 12h18M3 19h18"/></svg>
        </button>
        <a class="institution" href="${home}" aria-label="دیده‌بان فرهنگ، صفحه اصلی">
            <img id="logo-img" width="840" height="227" src="${SITE.asset('images/culture-watch.png')}" alt="دیده‌بان فرهنگ">
        </a>
        <nav id="home-nav" aria-label="ناوبری اصلی">
            <a href="${home}" data-nav="home">صفحه اصلی</a>
            <details id="special-products">
                <summary>محصولات تخصصی</summary>
                <div class="product-list">${productLinks(false)}</div>
            </details>
            <a href="${SITE.page('profiles.html')}" data-nav="profiles">نمایه</a>
            <a href="${SITE.page('about.html')}" data-nav="about">درباره سامانه</a>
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
    const disclosure = nav.querySelector('#special-products');
    const summary = disclosure.querySelector('summary');
    const accountLinks = [root.querySelector('#btn-profile')];
    if (['profile','tickets','contributions','admin'].includes(page)) {
        const accountNav = document.createElement('nav');
        accountNav.className = 'account-sections';
        accountNav.setAttribute('aria-label','بخش‌های حساب کاربری');
        accountNav.innerHTML = `
            <a href="${SITE.page('profile.html')}">حساب من</a>
            <a href="${SITE.page('profile.html')}#password" id="btn-password">تغییر رمز عبور</a>
            <a href="${SITE.page('tickets.html')}" id="btn-my-tickets">تیکت‌های من</a>
            <a href="${SITE.page('contributions.html')}" id="btn-my-contributions">مشارکت‌های من</a>
            <a href="${SITE.page('admin.html')}" id="btn-admin-panel" hidden>پنل مدیریت</a>`;
        accountLinks.push(...accountNav.children);
        root.after(accountNav);
    }
    function setMenu(open) {
        if (!open) disclosure.open = false;
        menu.setAttribute('aria-expanded', String(open));
        nav.classList.toggle('open', open);
    }
    function syncNavigation() {
        let active = page;
        if (page === 'index') {
            active = ['#auth','#atlas'].includes(location.hash) ? '' : 'home';
        } else if (page === 'tickets') active = 'support';
        for (const link of nav.querySelectorAll('[data-nav]')) {
            if (link.dataset.nav === active) link.setAttribute('aria-current','page');
            else link.removeAttribute('aria-current');
        }
        for (const link of accountLinks) {
            const current = link.pathname === location.pathname &&
                (page !== 'profile' || (link.hash === '#password') === (location.hash === '#password'));
            if (current) link.setAttribute('aria-current','page');
            else link.removeAttribute('aria-current');
        }
        setMenu(false);
    }
    menu.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
    document.addEventListener('click', event => {
        if (!menu.contains(event.target) && !summary.contains(event.target)) setMenu(false);
    }, true);
    document.addEventListener('focusin', event => {
        if (!disclosure.contains(event.target)) disclosure.open = false;
        if (!menu.contains(event.target) && !nav.contains(event.target)) setMenu(false);
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (disclosure.open) {
            disclosure.open = false;
            summary.focus();
        } else if (nav.classList.contains('open')) {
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
