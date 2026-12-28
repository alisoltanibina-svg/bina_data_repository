// Explicit admin grants, optimistic concurrency, and reviewed enforcement rollout.
(() => {
    let dialog,version=0,generation=0,ticketReference=null,requestContext=null;
    const node=(tag,text,className)=>{const el=document.createElement(tag);if(text)el.textContent=text;if(className)el.className=className;return el;};
    function fail(message){const el=dialog.querySelector('[data-error]');el.textContent=message;el.hidden=false;}
    function render(data) {
        version=data.version;dialog.replaceChildren();
        const title=node('h2','دسترسی‌های '+(requestContext?.name || 'کاربر '+Number(data.user_id).toLocaleString('fa-IR',{useGrouping:false}))),copy=node('p',data.enforced?'قواعد دسترسی فعال است. تغییرات از درخواست بعدی اعمال می‌شوند.':'محدودسازی غیرفعال است؛ مجوزهای این فرم فعلاً فقط ذخیره می‌شوند و دسترسی کاربران را محدود نمی‌کنند. برای اعمال آن‌ها، در «وضعیت سامانه ← کنترل دسترسی صفحات» گزینه «فعال‌سازی قواعد دسترسی» را بزنید.');
        if(!data.enforced){copy.className='access-staging-warning';copy.setAttribute('role','status');}
        const error=node('p');error.dataset.error='';error.hidden=true;error.setAttribute('role','alert');
        dialog.append(title,copy,error);
        if(requestContext) {
            const summary=node('section',null,'access-request-summary');
            const page=data.pages.find(p=>p.page_key===requestContext.page_key);
            summary.append(node('h3','درخواست کاربر'),node('p',page?.title || 'بخش درخواستی مشخص نیست'));
            const ids=requestContext.province_ids || [];
            if(page?.supports_provinces)summary.append(node('p',ids.length?'استان‌های درخواستی: '+ids.map(id=>data.provinces.find(p=>Number(p.province_id)===Number(id))?.province_name || 'استان با شناسه '+Number(id).toLocaleString('fa-IR',{useGrouping:false})).join('، '):'کاربر استان مشخصی انتخاب نکرده است.'));
            summary.append(node('p','گزینه‌های زیر دسترسی فعلی کاربر را نشان می‌دهند. درخواست به‌صورت خودکار انتخاب یا تأیید نشده است.'));
            dialog.append(summary);
        }
        const fields=node('div');fields.dataset.grants='';
        if(data.is_admin)dialog.append(node('p','این حساب مدیر است و به همه بخش‌ها دسترسی دارد.'));
        for(const page of data.pages) {
            const grant=data.grants.find(g=>g.page_key===page.page_key);
            const row=node('section',null,'access-page-row');row.dataset.key=page.page_key;
            if(requestContext?.page_key===page.page_key){row.classList.add('is-requested');row.append(node('p','بخش درخواستی کاربر','access-request-marker'));}
            const label=node('label'),check=node('input');check.type='checkbox';check.checked=data.is_admin || !!grant;check.dataset.allow='';check.disabled=data.is_admin || !page.enabled;
            label.append(check,node('span',page.title));row.append(label);
            if(!data.is_admin && !page.supports_provinces && grant?.province_scope==='selected'){
                check.checked=false;
                check.indeterminate=true;
                const note=node('p','دسترسی محدود قبلی حفظ می‌شود. برای دسترسی کامل، این گزینه را انتخاب کنید.');
                check.addEventListener('change',()=>note.remove(),{once:true});
                row.append(note);
            }
            if(page.supports_provinces) {
                const controls=node('div');controls.dataset.scopeControls='';controls.hidden=!check.checked;
                const select=node('select');select.setAttribute('aria-label','دامنه استان‌های '+page.title);select.dataset.scope='';
                for(const [value,title] of [['selected','استان‌های مشخص'],['all','همه استان‌ها']]){const option=node('option',title);option.value=value;select.append(option);}
                select.value=data.is_admin?'all':grant?.province_scope || 'selected';select.disabled=data.is_admin;
                const provinces=node('div',null,'access-province-list');provinces.hidden=select.value==='all';
                for(const province of data.provinces) {
                    const item=node('label'),input=node('input');input.type='checkbox';input.value=province.province_id;input.dataset.province='';input.checked=!!grant?.province_ids.includes(province.province_id);input.disabled=data.is_admin;
                    item.append(input,node('span',province.province_name));provinces.append(item);
                }
                select.onchange=()=>{provinces.hidden=select.value==='all';};
                check.onchange=()=>{controls.hidden=!check.checked;};
                const copy=node('button','اعمال همین استان‌ها به بخش‌های فعال');copy.type='button';copy.disabled=data.is_admin;
                copy.onclick=()=>{
                    const selected=new Set(Array.from(provinces.querySelectorAll('input:checked'),input=>input.value));
                    for(const target of fields.children){
                        if(!target.querySelector('[data-allow]').checked)continue;
                        const scope=target.querySelector('[data-scope]');if(!scope)continue;
                        scope.value=select.value;
                        target.querySelectorAll('[data-province]').forEach(input=>{input.checked=selected.has(input.value);});
                        scope.dispatchEvent(new Event('change'));
                    }
                };
                controls.append(select,provinces,copy);row.append(controls);
            }
            fields.append(row);
        }
        dialog.append(fields);
        const history=node('details'),summary=node('summary','سابقه تغییر دسترسی‌ها'),list=node('ol');history.append(summary,list);
        for(const event of data.events){
            const item=node('li',(event.actor_name || 'مدیر')+' · '+new Date(event.created_at).toLocaleString('fa-IR')+' · '+(data.pages.find(p=>p.page_key===event.page_key)?.title || event.action));
            const describe=grant=>!grant?'بدون دسترسی':grant.province_scope==='all'?'همه استان‌ها':data.provinces.filter(p=>grant.province_ids?.includes(p.province_id)).map(p=>p.province_name).join('، ');
            item.append(node('p',describe(event.before)+' ← '+describe(event.after)));list.append(item);
        }
        dialog.append(history);
        const actions=node('div'),save=node('button','ذخیره دسترسی‌ها'),close=node('button','بستن');save.type=close.type='button';save.disabled=data.is_admin;close.onclick=()=>dialog.close();
        save.onclick=async()=>{
            const grants=[];
            for(const row of fields.children) {
                const allowed=row.querySelector('[data-allow]');
                if(allowed.indeterminate){
                    grants.push(data.grants.find(grant=>grant.page_key===row.dataset.key));
                    continue;
                }
                if(!allowed.checked || allowed.disabled)continue;
                const province_scope=row.querySelector('[data-scope]')?.value || 'all';
                const province_ids=province_scope==='selected'?Array.from(row.querySelectorAll('[data-province]:checked'),i=>Number(i.value)):[];
                if(province_scope==='selected' && !province_ids.length){fail('برای هر بخش فعال، حداقل یک استان یا گزینه همه استان‌ها را انتخاب کنید.');return;}
                grants.push({page_key:row.dataset.key,province_scope,province_ids});
            }
            const request=++generation;save.disabled=true;
            try {
                const next=await adminFetch('/api/admin/access/users/'+data.user_id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({version,grants,ticket_reference:ticketReference})});
                if(request===generation){render(next);showNotice(next.enforced?'دسترسی‌ها ذخیره شد و از درخواست بعدی اعمال می‌شود.':'مجوزها فقط ذخیره شد؛ محدودسازی هنوز غیرفعال است. برای اعمال آن‌ها، قواعد دسترسی را در «وضعیت سامانه» فعال کنید.');}
            }catch(error){if(request===generation){fail(error.message);save.disabled=false;}}
        };
        actions.append(save,close);dialog.append(actions);
    }
    async function open(userId,reference=null,context=null) {
        const request=++generation;ticketReference=reference;requestContext=context;
        if(!dialog){dialog=node('dialog',null,'access-denied-dialog access-editor');dialog.style.maxHeight='85dvh';dialog.style.overflowY='auto';document.body.append(dialog);dialog.addEventListener('close',()=>{generation++;});}
        dialog.replaceChildren(node('p','در حال دریافت دسترسی‌ها…'));if(!dialog.open)dialog.showModal();
        try{const data=await adminFetch('/api/admin/access/users/'+encodeURIComponent(userId));if(request===generation)render(data);}
        catch(error){if(request===generation){dialog.replaceChildren(node('p',error.message));const close=node('button','بستن');close.onclick=()=>dialog.close();dialog.append(close);}}
    }
    async function rollout() {
        const area=document.querySelector('#view-ops .admin-ops');if(!area)return;
        const card=node('article',null,'admin-ops-card access-editor');card.id='access-rollout';card.append(node('h2','کنترل دسترسی صفحات'));
        const state=node('p','در حال دریافت وضعیت…'),details=node('details'),summary=node('summary','بررسی حساب‌ها پیش از فعال‌سازی'),list=node('ul'),button=node('button','دریافت وضعیت');details.append(summary,list);card.append(state,details,button);area.append(card);
        async function refresh(){
            try {
                const data=await adminFetch('/api/admin/access/status');
                state.textContent=data.enforced?'قواعد دسترسی فعال است؛ بخش‌های بدون مجوز قفل هستند.':'قواعد هنوز فعال نیست. ابتدا دسترسی کاربران موجود را تعیین کنید؛ سپس فعال‌سازی را بزنید.';
                list.replaceChildren();
                for(const user of data.users){const item=node('li'),edit=node('button',(user.name || 'کاربر '+user.id)+' · '+user.granted_pages+' بخش');edit.onclick=()=>open(user.id);item.append(edit);list.append(item);}
                button.textContent=data.enforced?'بازگشت به مرحله آماده‌سازی':'فعال‌سازی قواعد دسترسی';
                button.onclick=async()=>{
                    const enabled=!data.enforced;
                    if(!confirm(enabled?'مجوز کاربران را بررسی کرده‌اید؟ با فعال‌سازی، همه بخش‌های بدون مجوز برای کاربران قفل می‌شوند.':'محدودسازی برای همه کاربران غیرفعال و مرحله آماده‌سازی فعال شود؟'))return;
                    button.disabled=true;
                    try{await adminFetch('/api/admin/access/enforcement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled,confirm_unassigned_locked:enabled})});await refresh();}
                    catch(error){state.textContent=error.message;}finally{button.disabled=false;}
                };
            }catch(error){state.textContent=error.message;button.textContent='تلاش دوباره';button.onclick=refresh;}
        }
        await refresh();
    }
    window.AdminAccess={open};
    document.addEventListener('DOMContentLoaded',rollout);
})();
