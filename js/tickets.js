// Account ticket history uses authenticated owner-scoped APIs; conversation text is never HTML.
(() => {
    'use strict';
    const $ = id => document.getElementById('my-ticket-' + id);
    const labels = {open:'باز',in_progress:'در حال بررسی',awaiting_user:'منتظر پاسخ شما',closed:'بسته شده'};
    const summary = ticket => Object.fromEntries(['reference','subject','category','status','created_at','updated_at'].map(key => [key,ticket[key]]));
    let rows = [], cursor = null, selected = '', draftReference = '', listVersion = 0, detailVersion = 0;
    let loading = false, reading = false, creating = false, sending = false, redirecting = false;
    const waits = new Map();
    const createFiles = window.TicketAttachments?.create($('create-files'));
    const replyFiles = window.TicketAttachments?.create($('reply-files'), () => selected);
    const attachmentUrls = [];
    window.addEventListener('pagehide', event => { if (event.persisted) return; createFiles?.reset(); replyFiles?.reset(); window.TicketAttachments?.revoke(attachmentUrls); });

    let accessContext=null;
    let view = 'empty';
    let ticketClosed = false;
    function setView(next) {
        view = next;
        $('create').hidden = next !== 'create';
        $('detail').hidden = next !== 'detail';
        $('placeholder').hidden = !['empty', 'loading'].includes(next);
        $('submit').hidden = next !== 'create';
        $('send').hidden = next !== 'detail' || ticketClosed;
        $('new').classList.toggle('is-selected', next === 'create');
        $('new').setAttribute('aria-pressed', String(next === 'create'));
    }
    function openCreate() {
        if (creating || sending || !allowSwitch()) return;
        ++detailVersion;
        reading = false;
        $('reply').value = ''; replyFiles?.clear();
        clearError();
        setView('create');
        renderList();
        $('subject').focus();
    }

    function clearError() { $('error').hidden = true; }
    function error(err) { if (err.inlineDisplayed) { clearError(); return; } $('error').hidden = false; $('error').textContent = (err.message || 'ارتباط با سامانه ممکن نشد. دوباره تلاش کنید.') + (err.reference ? ' · کد خطا: ' + err.reference : ''); }
    async function request(path, options = {}) {
        const method = options.method || 'GET';
        const key = method + ':' + path.split('?')[0];
        const remaining = Math.ceil(((waits.get(key) || 0) - Date.now()) / 1000);
        if (remaining > 0) throw new Error('برای این اقدام ' + remaining + ' ثانیه صبر کنید.');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        let response;
        try {
            response = await (typeof apiFetch === 'function' ? apiFetch : fetch)(API_BASE_URL + path,{method,credentials:'include',cache:'no-store',signal:controller.signal,
                headers:options.body ? {'Content-Type':'application/json'} : {},body:options.body ? JSON.stringify(options.body) : undefined});
        } catch (_) { throw new Error('ارتباط برقرار نشد. اطلاعات فرم حفظ شده است؛ دوباره تلاش کنید.'); }
        finally { clearTimeout(timer); }
        const data = await response.json().catch(() => ({}));
        if (response.status === 401 && !redirecting) {
            redirecting = true; setAuthNext({page:'tickets'}); location.replace(authLoginUrl());
            throw new Error('برای مشاهده تیکت‌ها وارد حساب شوید.');
        }
        if (!response.ok) {
            const detail = data.detail || {};
            const err = new Error(typeof detail === 'string' ? detail : detail.message || 'انجام این اقدام ممکن نشد. دوباره تلاش کنید.');
            err.code = detail.code; err.reference = response.headers.get('X-Request-ID') || detail.reference || '';
            const seconds = Number(response.headers.get('Retry-After') || detail.retry_after || data.retry_after || 0);
            if (seconds > 0) waits.set(key,Date.now()+seconds*1000);
            throw err;
        }
        return data;
    }
    function formatTicketDate(value) {
        const date = new Date(value);
        if (!Number.isFinite(date.getTime())) return '—';
        return date.toLocaleString('fa-IR', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        });
    }
    function badge(status) {
        const item = document.createElement('span'); item.className = 'support-badge'; item.dataset.status = status;
        item.textContent = labels[status] || status; return item;
    }
    function renderList() {
        $('list').replaceChildren(); $('empty').hidden = rows.length !== 0 || loading;
        rows.forEach(ticket => {
            const item = document.createElement('li'); const button = document.createElement('button'); button.type = 'button';
            button.classList.toggle('is-selected',ticket.reference === selected && view !== 'create'); button.setAttribute('aria-pressed',String(ticket.reference === selected && view !== 'create'));
            const title = document.createElement('strong'); title.textContent = ticket.subject;
            const when = document.createElement('small'); when.textContent = 'تاریخ ایجاد: ' + formatTicketDate(ticket.created_at);
            const status = document.createElement('span'); status.className = 'account-ticket-status';
            const statusLabel = document.createElement('span'); statusLabel.textContent = 'وضعیت:';
            status.append(statusLabel,badge(ticket.status));
            button.title = ticket.reference === selected && view !== 'create' ? 'بستن گفتگو' : 'مشاهده گفتگو';
            button.append(title,when,status);
            button.onclick = () => ticket.reference === selected && view !== 'create' ? deselect() : select(ticket.reference);
            item.append(button); $('list').append(item);
        });
    }
    function upsert(ticket) {
        const index = rows.findIndex(row => row.reference === ticket.reference);
        if (index < 0) rows.unshift(summary(ticket)); else rows[index] = summary(ticket);
        rows.sort((a,b) => new Date(b.updated_at) - new Date(a.updated_at)); renderList();
    }
    function setReplyClosed(closed) {
        ticketClosed = closed;
        $('reply-form').hidden = closed;
        $('reply').disabled = closed;
        replyFiles?.setDisabled(closed);
        $('closed').hidden = !closed;
        $('send').hidden = closed || view !== 'detail';
        $('send').disabled = closed || sending || reading;
    }
    function renderTicket(ticket) {
        setReplyClosed(ticket.status === 'closed');
        setView('detail');
        $('title').textContent = ticket.subject;
        $('created').textContent = formatTicketDate(ticket.created_at); $('created').dateTime = ticket.created_at;
        $('status').textContent = labels[ticket.status] || ticket.status; $('status').dataset.status = ticket.status;
        window.TicketAttachments?.revoke(attachmentUrls);
        $('messages').replaceChildren();
        (ticket.messages || []).forEach(message => {
            const item = document.createElement('article'); item.className = 'support-message' + (message.author === 'support' ? ' is-support' : '');
            const who = document.createElement('small'); who.textContent = (message.author === 'support' ? 'پشتیبانی' : 'شما') + ' · ' + formatTicketDate(message.created_at);
            const body = document.createElement('p'); body.textContent = message.body;
            item.append(who,body);
            window.TicketAttachments?.render(item, message.attachments, attachmentUrls);
            $('messages').append(item);
        });
        $('messages').scrollTop = $('messages').scrollHeight;
    }
    async function load(more = false) {
        if (more && (loading || !cursor)) return;
        const version = ++listVersion; loading = true; $('loading').hidden = false; $('refresh').disabled = true; $('more').disabled = true; clearError();
        try {
            const data = await request('/api/account/tickets' + (more ? '?cursor=' + encodeURIComponent(cursor) : ''));
            if (version !== listVersion) return;
            rows = more ? rows.concat(data.tickets.filter(ticket => !rows.some(row => row.reference === ticket.reference))) : data.tickets;
            cursor = data.next_cursor; $('more').hidden = !cursor; renderList();
        } catch (err) { if (version === listVersion) error(err); }
        finally {
            if (version === listVersion) { loading = false; $('loading').hidden = true; $('refresh').disabled = false; $('more').disabled = false; renderList(); }
        }
    }
    function allowSwitch() { return (!$('reply').value.trim() && !replyFiles?.hasFiles()) || window.confirm('پاسخ نوشته‌شده هنوز ارسال نشده است. ادامه می‌دهید؟'); }
    function deselect() {
        if (creating || sending || !allowSwitch()) return;
        ++detailVersion;
        selected = ''; reading = false;
        $('reply').value = ''; replyFiles?.clear();
        window.TicketAttachments?.revoke(attachmentUrls);
        $('messages').replaceChildren();
        clearError();
        setView('empty');
        $('placeholder-text').textContent = 'برای مشاهده گفتگو، یک تیکت را انتخاب کنید.';
        renderList();
    }
    async function select(reference) {
        if (creating || sending || (reference !== selected && !allowSwitch())) return;
        const version = ++detailVersion;
        if (reference !== selected || view !== 'detail') {
            $('reply').value = ''; replyFiles?.clear(); setView('loading');
            $('placeholder-text').textContent = 'در حال دریافت گفتگو…';
        }
        selected = reference; reading = true; $('send').disabled = true; clearError(); renderList();
        try {
            const ticket = await request('/api/account/tickets/' + encodeURIComponent(reference));
            if (version !== detailVersion) return;
            renderTicket(ticket); upsert(ticket);
            if (window.matchMedia('(max-width:800px)').matches) $('detail').scrollIntoView({block:'start',behavior:'smooth'});
        } catch (err) { if (version === detailVersion) error(err); }
        finally { if (version === detailVersion) { reading = false; $('send').disabled = ticketClosed; } }
    }
    $('new').onclick = openCreate;
    $('reply-cancel').onclick = deselect;
    $('cancel').onclick = () => {
        if (creating) return;
        if (selected) select(selected);
        else {
            setView('empty');
            $('placeholder-text').textContent = 'برای مشاهده گفتگو، یک تیکت را انتخاب کنید.';
            renderList();
        }
    };
    $('refresh').onclick = () => load();
    $('more').onclick = () => load(true);
    $('create-form').onsubmit = async event => {
        event.preventDefault(); if (creating || sending || !$('create-form').reportValidity()) return;
        creating = true; $('submit').disabled = true; clearError(); draftReference ||= newTicketReference();
        try {
            const attachment_ids = createFiles ? await createFiles.upload() : [];
            const ticket = await request('/api/account/tickets',{method:'POST',body:{reference:draftReference,category:$('category').value,subject:$('subject').value.trim(),message:$('message').value.trim(),attachment_ids,request_context:$('category').value==='access_request'?{page_key:$('access-page').value,province_ids:Array.from($('access-provinces').querySelectorAll('input:checked'),i=>Number(i.value))}:null}});
            draftReference = ''; createFiles?.reset(); $('create-form').reset(); $('create').hidden = true;
            sessionStorage.removeItem('bina-access-request');accessContext=null;$('access').hidden=true;$('access-page').required=false;
            if(new URLSearchParams(location.search).has('access_page'))history.replaceState(null,'',location.pathname);
            selected = ticket.reference; ++detailVersion; reading = false; $('send').disabled = ticketClosed; renderTicket(ticket); upsert(ticket); await load();
            $('detail').scrollIntoView({block:'start',behavior:'smooth'});
        } catch (err) { if (err.code === 'reference-conflict') draftReference = ''; error(err); }
        finally { creating = false; $('submit').disabled = false; }
    };
    $('reply-form').onsubmit = async event => {
        event.preventDefault(); if (!selected || ticketClosed || creating || sending || reading || !$('reply-form').reportValidity()) return;
        const reference = selected; sending = true; $('send').disabled = true; clearError();
        try {
            const attachment_ids = replyFiles ? await replyFiles.upload() : [];
            const ticket = await request('/api/account/tickets/' + encodeURIComponent(reference) + '/reply',{method:'POST',body:{message:$('reply').value.trim(),attachment_ids}});
            $('reply').value = ''; replyFiles?.reset(); renderTicket(ticket); upsert(ticket);
        } catch (err) {
            if (err.code === 'ticket-closed') {
                setReplyClosed(true);
                $('status').textContent = labels.closed; $('status').dataset.status = 'closed';
                const row = rows.find(ticket => ticket.reference === reference);
                if (row) { row.status = 'closed'; renderList(); }
            }
            error(err);
        }
        finally { sending = false; $('send').disabled = ticketClosed; }
    };
    async function initializeAccessRequest() {
        const data=await window.BinaAccess.ready();
        const pageSelect=$('access-page');
        for(const page of data.pages){const option=document.createElement('option');option.value=page.page_key;option.textContent=page.title;pageSelect.append(option);}
        for(const province of data.provinces || []){
            const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.value=province.province_id;
            label.append(check,document.createTextNode(province.province_name));$('access-provinces').append(label);
        }
        function updateScope(){
            const supported=data.pages.find(p=>p.page_key===pageSelect.value)?.supports_provinces;
            $('access-scope').hidden=!supported;
            if(!supported)$('access-provinces').querySelectorAll('input').forEach(input=>{input.checked=false;});
        }
        function toggle(){const active=$('category').value==='access_request';$('access').hidden=!active;pageSelect.required=active;updateScope();}
        $('category').addEventListener('change',toggle);
        pageSelect.addEventListener('change',updateScope);
        let requested=new URLSearchParams(location.search).get('access_page');
        try{accessContext=JSON.parse(sessionStorage.getItem('bina-access-request') || 'null');requested ||= accessContext?.page_key;}catch(_){}
        if(requested && data.pages.some(p=>p.page_key===requested)){
            $('category').value='access_request';pageSelect.value=requested;
            if(!$('subject').value)$('subject').value='درخواست دسترسی به '+data.pages.find(p=>p.page_key===requested).title;
            if(!$('message').value)$('message').value='لطفاً درخواست دسترسی من به این بخش را بررسی کنید.';
            if(accessContext?.page_key===requested && accessContext.province){
                const normalize=name=>name.replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\s\u200c]/g,'');
                const province=(data.provinces || []).find(p=>normalize(p.province_name)===normalize(accessContext.province));
                if(province)$('access-provinces').querySelector('input[value="'+province.province_id+'"]').checked=true;
            }
        }
        toggle();
    }
    setInterval(() => {
        const seconds = Math.max(0,...Array.from(waits.values(),until => Math.ceil((until-Date.now())/1000)));
        $('wait').hidden = !seconds; $('wait').textContent = seconds ? 'محدودیت موقت برخی اقدامات: ' + seconds + ' ثانیه تا تلاش بعدی.' : '';
    },1000);
    setView('create');
    load();
    initializeAccessRequest();
})();
