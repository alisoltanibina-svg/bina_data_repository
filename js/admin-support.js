// Administrator-only ticket inbox. Never render submitted text as HTML.
(() => {
    const $ = id => document.getElementById(id);
    const labels = {open:'باز',in_progress:'در حال بررسی',awaiting_user:'منتظر کاربر',closed:'بسته شده'};
    const categories = {login:'ورود',register:'ثبت‌نام',reset:'بازیابی رمز',otp:'کد پیامک',account:'حساب',atlas:'اطلس',explorer:'کاوشگر',profile:'پروفایل',access_request:'درخواست دسترسی',other:'سایر'};
    let rows = [], next = 0, selected = '', selection = 0, loading = false, saving = false;
    function error(err) { if (err.inlineDisplayed) { $('tickets-error').hidden = true; return; } $('tickets-error').hidden = false; $('tickets-error').textContent = err.message || 'دریافت تیکت ممکن نشد.'; }
    function renderList() {
        $('tickets-list').replaceChildren();
        $('tickets-empty').hidden = rows.length !== 0;
        rows.forEach(ticket => {
            const item = document.createElement('li'); const button = document.createElement('button'); button.type = 'button';
            button.classList.toggle('is-selected',ticket.reference === selected);
            const title = document.createElement('strong'); title.textContent = ticket.subject;
            const meta = document.createElement('small'); meta.textContent = ticket.reference + ' · ' + labels[ticket.status] + ' · ' + new Date(ticket.updated_at).toLocaleString('fa-IR');
            button.append(title,meta); button.onclick = () => select(ticket.reference); item.append(button); $('tickets-list').append(item);
        });
    }
    let files = null;
    const attachmentUrls = [];
    function render(ticket) {
        $('ticket-detail').hidden = false;
        $('ticket-subject').textContent = ticket.subject;
        $('ticket-context').textContent = [ticket.reference,ticket.user_id ? 'حساب کاربری: ' + ticket.user_id : 'تیکت مهمان','موضوع: ' + (categories[ticket.category] || ticket.category), 'نام: ' + (ticket.name || 'ثبت نشده'), (ticket.user_id ? 'شماره تلفن حساب کاربری: ' : 'شماره اعلامی: ') + (ticket.phone || 'ثبت نشده'), 'مرحله: ' + (ticket.stage || '—'), 'کد خطا: ' + (ticket.error_code || '—'), 'مرجع خطا: ' + (ticket.error_reference || '—')].join('\n');
        let grantButton=$('ticket-access-grant');
        if(!grantButton){grantButton=document.createElement('button');grantButton.type='button';grantButton.id='ticket-access-grant';grantButton.className='support-button secondary';grantButton.textContent='مدیریت دسترسی‌های این کاربر';$('ticket-context').after(grantButton);}
        grantButton.hidden=!(ticket.category==='access_request' && ticket.user_id);
        grantButton.onclick=()=>window.AdminAccess.open(ticket.user_id,ticket.reference);
        if(ticket.request_context)$('ticket-context').textContent+='\nبخش درخواستی: '+ticket.request_context.page_key+' · استان‌ها: '+(ticket.request_context.province_ids || []).join('، ');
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
        try { const ticket = await adminFetch('/api/admin/support/tickets/' + encodeURIComponent(reference)); if (version === selection) render(ticket); }
        catch (err) { if (version === selection) error(err); }
    }
    async function load(more = false) {
        if (loading || saving) return;
        loading = true; $('tickets-refresh').disabled = true; $('tickets-more').disabled = true; $('tickets-error').hidden = true;
        try {
            const data = await adminFetch('/api/admin/support/tickets?status=' + encodeURIComponent($('tickets-filter').value) + '&offset=' + (more ? next : 0));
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
