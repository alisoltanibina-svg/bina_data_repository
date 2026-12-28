// Server-backed capabilities; the backend independently authorizes every API.
(() => {
    let pending=null,capabilities=null,dialog=null;
    let knownVersion;
    const protectedView=()=>/\/(profiles|surveys|statistics|locations|contributions|place-register|place-reviews|bubble-chart|explorer)\.html$/.test(location.pathname);
    async function ready(refresh=false) {
        if(refresh){pending=null;capabilities=null;}
        if(!pending)pending=fetch((window.API_BASE_URL || '')+'/api/access/pages',{credentials:'include',cache:'no-store'})
            .then(async response=>{if(!response.ok)throw new Error('access');return response.json();})
            .then(data=>{
                const changed=knownVersion!==undefined && knownVersion!==data.version;
                knownVersion=data.version;capabilities=data;
                document.dispatchEvent(new CustomEvent('bina-access-ready',{detail:data}));
                if(changed && protectedView())location.reload();
                return data;
            })
            .catch(()=>{pending=null;return {pages:[],unavailable:true};});
        return pending;
    }
    async function canAccess(key){const data=await ready();return data.pages.some(page=>page.page_key===key && page.allowed);}
    function showDenied(key,province,message) {
        if(!dialog) {
            dialog=document.createElement('dialog');dialog.className='access-denied-dialog';
            const title=document.createElement('h2');title.textContent='دسترسی محدود است';
            const text=document.createElement('p');
            const actions=document.createElement('div'),request=document.createElement('button'),close=document.createElement('button');
            request.type=close.type='button';request.textContent='درخواست دسترسی';close.textContent='بستن';
            request.dataset.accessRequest='';
            close.onclick=()=>dialog.close();request.onclick=()=>{
                const context={page_key:dialog.dataset.page};
                if(dialog.dataset.province)context.province=dialog.dataset.province;
                sessionStorage.setItem('bina-access-request',JSON.stringify(context));
                location.href=SITE.page('tickets.html')+'?access_page='+encodeURIComponent(context.page_key);
            };
            dialog.setAttribute('aria-label','درخواست دسترسی');actions.append(request,close);dialog.append(title,text,actions);document.body.append(dialog);
        }
        const unavailable=key==='typologies';
        dialog.querySelector('[data-access-request]').hidden=unavailable;
        dialog.dataset.page=key || '';
        dialog.dataset.province=key==='surveys'?'':province || '';
        dialog.querySelector('p').textContent=unavailable?'این بخش در حال حاضر در دسترس نیست.':message || 'شما به این صفحه دسترسی ندارید. برای درخواست دسترسی، لطفاً یک تیکت پشتیبانی ثبت کنید.';
        if(!dialog.open)dialog.showModal();
    }
    async function handleResponse(response) {
        const version=response.headers.get('X-Access-Version');
        if(version!==null && knownVersion!==undefined && Number(version)!==knownVersion)await ready(true);
        if(response.status!==403)return;
        const data=await response.clone().json().catch(()=>({})),detail=data.detail || {};
        if(!['page_access_denied','province_access_denied'].includes(detail.code))return;
        pending=null;capabilities=null;showDenied(detail.page_key,detail.province);
        document.dispatchEvent(new CustomEvent('bina-access-denied',{detail}));
    }
    function decorate(element,key) {
        if(!key)return;element.dataset.accessKey=key;
        ready().then(data=>{
            const page=data.pages.find(p=>p.page_key===key),locked=!page?.allowed;
            element.classList.toggle('access-locked',locked);
            let lock=element.querySelector('.access-lock');
            if(locked && !lock){lock=document.createElement('span');lock.className='access-lock';lock.textContent='🔒';lock.setAttribute('aria-label','بدون دسترسی');element.append(lock);}
            if(!locked)lock?.remove();
        });
    }
    async function guard() {
        const filename=location.pathname.split('/').pop();
        const key={'profiles.html':'profiles','surveys.html':'surveys','statistics.html':'statistics','locations.html':'locations','contributions.html':'locations','place-register.html':'locations','place-reviews.html':'locations','bubble-chart.html':'dashboards'}[filename];
        if(key && !(await canAccess(key)))showDenied(key);
        document.querySelectorAll('[data-unavailable-page]').forEach(button=>decorate(button,button.dataset.nav==='types'?'typologies':'profiles'));
    }
    document.addEventListener('click',async event=>{
        const button=event.target.closest('[data-unavailable-page]');if(!button)return;
        const key=button.dataset.nav==='types'?'typologies':'profiles';
        if(!capabilities?.pages.some(p=>p.page_key===key && p.allowed)) {
            event.preventDefault();event.stopImmediatePropagation();
            if(!await canAccess(key))showDenied(key);
        }
    },true);
    window.BinaAccess={ready,canAccess,showDenied,handleResponse,decorate};
    window.addEventListener('bina-session-changed',()=>{ready(true).then(guard);});
    window.addEventListener('pageshow',event=>{if(event.persisted)ready(true).then(guard);});
    window.addEventListener('focus',()=>{if(protectedView())ready(true).then(guard);});
    document.addEventListener('DOMContentLoaded',guard);
})();
