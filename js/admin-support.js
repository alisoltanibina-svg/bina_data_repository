// Administrator-only ticket inbox. Never render submitted text as HTML.
(() => {
    const $ = id => document.getElementById(id);
    const labels = {open:'باز',in_progress:'در حال بررسی',awaiting_user:'منتظر کاربر',closed:'بسته شده'};
    const categories = {login:'ورود',register:'ثبت‌نام',reset:'بازیابی رمز',otp:'کد پیامک',account:'حساب',atlas:'اطلس',explorer:'کاوشگر',profile:'پروفایل',access_request:'درخواست دسترسی',other:'سایر'};
    let rows = [], next = 0, selected = '', selection = 0, loading = false, saving = false;
    let catalog = {pages:[],provinces:[]}, catalogPending = null;
    const node = (tag,text,className) => {const el=document.createElement(tag);if(text)el.textContent=text;if(className)el.className=className;return el;};
    const number = value => Number(value).toLocaleString('fa-IR',{useGrouping:false});
    const pageFor = ticket => catalog.pages.find(page=>page.page_key===ticket.request_context?.page_key);
    const pageTitle = ticket => pageFor(ticket)?.title || 'نام بخش در دسترس نیست';
    const provinceTitle = id => catalog.provinces.find(p=>Number(p.province_id)===Number(id))?.province_name || 'استان با شناسه '+number(id);
    async function loadCatalog() {
        if(!catalogPending)catalogPending=Promise.resolve(window.BinaAccess?.ready()).then(data=>{
            if(data && !data.unavailable){catalog={pages:data.pages || [],provinces:data.provinces || []};}
            else catalogPending=null;
        }).catch(()=>{catalogPending=null;});
        await catalogPending;
    }
    function fact(list,label,value,ltr=false) {
        const field=node('div'),detail=node('dd',value || 'ثبت نشده');
        if(ltr)detail.dir='ltr';field.append(node('dt',label),detail);list.append(field);
    }
    function renderContext(ticket) {
        const root=$('ticket-context');root.replaceChildren();
        const access=ticket.category==='access_request';
        const head=node('div',null,'support-ticket-meta');
        head.append(node('span',categories[ticket.category] || 'سایر','support-badge'),node('span',labels[ticket.status],'support-badge'));
        root.append(head);
        const facts=node('dl',null,'support-ticket-facts');
        fact(facts,'درخواست‌کننده',ticket.name);
        fact(facts,ticket.user_id?'شماره تلفن حساب کاربری':'شماره اعلام‌شده',ticket.phone,true);
        fact(facts,'تاریخ ثبت',new Date(ticket.created_at).toLocaleString('fa-IR'));
        fact(facts,'کد پیگیری',ticket.reference,true);
        root.append(facts);
        if(access) {
            const card=node('section',null,'support-access-request');
            const title=node('h3','دسترسی درخواستی');title.id='ticket-access-heading';card.setAttribute('aria-labelledby',title.id);
            card.append(title,node('p',ticket.request_context?pageTitle(ticket):'بخش درخواستی مشخص نشده است','support-access-page'));
            const ids=ticket.request_context?.province_ids || [];
            if(pageFor(ticket)?.supports_provinces) {
                card.append(node('p','محدوده استانی','support-access-label'));
                if(ids.length) {
                    const provinces=node('ul',null,'support-access-provinces');
                    [...new Set(ids)].forEach(id=>provinces.append(node('li',provinceTitle(id))));card.append(provinces);
                } else card.append(node('p','کاربر استان مشخصی انتخاب نکرده است.'));
            }
            card.append(node('p','درخواست به‌تنهایی دسترسی ایجاد نمی‌کند. مجوزهای کاربر را بررسی و ذخیره کنید، سپس نتیجه را در پاسخ تیکت اعلام کنید.','support-hint'));
            if(ticket.user_id) {
                const grant=node('button','بررسی و تنظیم دسترسی‌ها','support-button');grant.id='ticket-access-grant';grant.type='button';
                grant.onclick=()=>window.AdminAccess.open(ticket.user_id,ticket.reference,{name:ticket.name,...ticket.request_context});card.append(grant);
            }
            root.append(card);
        }
        const details=node('details',null,'support-ticket-technical'),technical=node('dl',null,'support-ticket-facts');
        if(ticket.user_id)fact(technical,'شناسه حساب',number(ticket.user_id));
        for(const [key,label] of [['stage','مرحله'],['error_code','کد خطا'],['error_reference','مرجع خطا']])if(ticket[key])fact(technical,label,ticket[key],true);
        if(ticket.request_context)fact(technical,'اطلاعات ثبت‌شده درخواست',JSON.stringify(ticket.request_context),true);
        if(technical.children.length){details.append(node('summary','جزئیات فنی تیکت'),technical);root.append(details);}
    }
    function error(err) { if (err.inlineDisplayed) { $('tickets-error').hidden = true; return; } $('tickets-error').hidden = false; $('tickets-error').textContent = err.message || 'دریافت تیکت ممکن نشد.'; }
    function renderList() {
        $('tickets-list').replaceChildren();
        $('tickets-empty').hidden = rows.length !== 0;
        rows.forEach(ticket => {
            const item = document.createElement('li'); const button = document.createElement('button'); button.type = 'button';
            button.classList.toggle('is-selected',ticket.reference === selected);
            const title = document.createElement('strong'); title.textContent = ticket.subject;
            const meta = document.createElement('small'); meta.textContent = ticket.reference + ' · ' + labels[ticket.status] + ' · ' + new Date(ticket.updated_at).toLocaleString('fa-IR');
            const person=node('span',ticket.name || (ticket.user_id?'کاربر ثبت‌نام‌شده':'مهمان'),'support-ticket-person');
            button.append(title,person);
            if(ticket.category==='access_request')button.append(node('span','درخواست دسترسی'+(ticket.request_context?' · '+pageTitle(ticket):''),'support-ticket-kind'));
            button.append(meta);button.setAttribute('aria-pressed',String(ticket.reference===selected));button.onclick = () => select(ticket.reference); item.append(button); $('tickets-list').append(item);
        });
    }
    let files = null;
    const attachmentUrls = [];
    function render(ticket) {
        $('ticket-detail').hidden = false;
        $('ticket-subject').textContent = ticket.subject;
        renderContext(ticket);
        $('ticket-status').value = ticket.status;
        $('ticket-files').hidden = !ticket.user_id || ticket.status === 'closed';
        files?.setDisabled(!ticket.user_id || ticket.status === 'closed');
        window.TicketAttachments?.revoke(attachmentUrls);
        $('ticket-messages').replaceChildren();
        (ticket.messages || []).forEach(message => {
            const item = document.createElement('article'); item.className = 'support-message ' + (message.author === 'support' ? 'is-support' : '');
            const header = document.createElement('small'); header.textContent = (message.author === 'support' ? 'پشتیبانی' : 'کاربر') + ' · ' + new Date(message.created_at).toLocaleString('fa-IR');
            const body = document.createElement('p'); body.textContent = message.body; item.append(header,body);
            window.TicketAttachments?.render(item, message.attachments, attachmentUrls); $('ticket-messages').append(item);
        });
        $('ticket-history').replaceChildren();
        (ticket.status_history || []).forEach(event => {
            const item = document.createElement('li'); item.textContent = new Date(event.created_at).toLocaleString('fa-IR') + ' · ' + (labels[event.from] || '—') + ' ← ' + labels[event.to] + ' · ' + (event.actor_id ? 'مدیر ' + event.actor_id : 'کاربر'); $('ticket-history').append(item);
        });
    }
    async function select(reference) {
        if (saving) return;
        if (($('ticket-reply').value.trim() || files?.hasFiles()) && reference !== selected && !window.confirm('پاسخ نوشته‌شده هنوز ارسال نشده است. تیکت دیگری باز شود؟')) return;
        const version = ++selection; selected = reference; $('ticket-detail').hidden = true; renderList();
        $('ticket-reply').value = ''; files?.clear(); $('tickets-error').hidden = true;
        try {
            const [ticket] = await Promise.all([adminFetch('/api/admin/support/tickets/' + encodeURIComponent(reference)),loadCatalog()]);
            if (version === selection) {
                render(ticket);
                if($('ticket-detail').getClientRects().length) {
                    $('ticket-subject').tabIndex=-1;$('ticket-subject').focus({preventScroll:true});
                    $('ticket-detail').scrollIntoView({block:'start'});
                }
            }
        }
        catch (err) { if (version === selection) error(err); }
    }
    async function load(more = false) {
        if (loading || saving) return;
        loading = true; $('tickets-refresh').disabled = true; $('tickets-more').disabled = true; $('tickets-error').hidden = true;
        try {
            const [data] = await Promise.all([adminFetch('/api/admin/support/tickets?status=' + encodeURIComponent($('tickets-filter').value) + '&offset=' + (more ? next : 0)),loadCatalog()]);
            rows = more ? rows.concat(data.tickets.filter(ticket => !rows.some(row => row.reference === ticket.reference))) : data.tickets;
            next = data.next_offset; $('tickets-more').hidden = !data.has_more; renderList();
        } catch (err) { error(err); }
        finally { loading = false; $('tickets-refresh').disabled = false; $('tickets-more').disabled = false; }
    }
    function bind() {
        $('tickets-filter').value = 'open';
        files = window.TicketAttachments?.create($('ticket-files'), () => selected);
        window.addEventListener('pagehide', event => { if (event.persisted) return; files?.reset(); window.TicketAttachments?.revoke(attachmentUrls); });
        $('tickets-refresh').onclick = () => load();
        $('tickets-more').onclick = () => load(true);
        $('tickets-filter').onchange = () => load();
        $('ticket-update-form').onsubmit = async event => {
            event.preventDefault(); if (!selected || saving) return;
            if (files?.hasFiles() && !$('ticket-reply').value.trim()) { error(new Error('همراه پیوست، متن پاسخ را وارد کنید.')); return; }
            saving = true; $('ticket-save').disabled = true; $('tickets-error').hidden = true;
            try {
                const attachment_ids = files?.hasFiles() ? await files.upload() : [];
                const ticket = await adminFetch('/api/admin/support/tickets/' + encodeURIComponent(selected),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:$('ticket-status').value,message:$('ticket-reply').value.trim(),attachment_ids})});
                files?.reset(); render(ticket); $('ticket-reply').value = '';
                const index = rows.findIndex(row => row.reference === selected); if (index >= 0) rows[index] = ticket; renderList();
            } catch (err) { error(err); }
            finally { saving = false; $('ticket-save').disabled = false; }
        };
    }
    window.AdminSupport = {bind,load};
})();
