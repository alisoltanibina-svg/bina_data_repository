// Reuse existing admin actions; only adapt navigation and table presentation.
(() => {
    function setup() {
        const workspace=document.querySelector('.admin-workspace'),tabs=[...document.querySelectorAll('.admin-view-tab')];
        if(!workspace || !tabs.length)return;
        const navigation=document.createElement('label'),caption=document.createElement('span'),select=document.createElement('select');
        navigation.className='admin-mobile-navigation';caption.textContent='بخش مدیریت';select.id='admin-mobile-view';
        for(const tab of tabs){const option=document.createElement('option');option.value=tab.dataset.view;option.textContent=tab.textContent;select.append(option);}
        navigation.append(caption,select);document.querySelector('.admin-views').before(navigation);
        select.addEventListener('change',()=>tabs.find(tab=>tab.dataset.view===select.value)?.click());
        const filterControls=[];
        for(const filters of workspace.querySelectorAll('.admin-filters')) {
            const toggle=document.createElement('button');toggle.type='button';toggle.className='admin-mobile-filter-toggle';toggle.textContent='جستجو و فیلتر';
            toggle.setAttribute('aria-controls',filters.id);toggle.setAttribute('aria-expanded','false');
            filters.classList.add('admin-mobile-filters-collapsed');filters.before(toggle);
            toggle.onclick=()=>{const expanded=toggle.getAttribute('aria-expanded')!=='true';toggle.setAttribute('aria-expanded',String(expanded));filters.classList.toggle('admin-mobile-filters-collapsed',!expanded);};
            filterControls.push({filters,toggle});
            filters.addEventListener('input',synchronize);
        }
        let lastPane=null;
        function synchronize() {
            const active=tabs.find(tab=>tab.getAttribute('aria-selected')==='true');if(active)select.value=active.dataset.view;
            for(const {filters,toggle} of filterControls) {
                const count=[...filters.querySelectorAll('input')].filter(input=>input.value.trim()).length;
                const title='جستجو و فیلتر'+(count?' · '+count.toLocaleString('fa-IR')+' فعال':'');if(toggle.textContent!==title)toggle.textContent=title;
            }
            for(const table of workspace.querySelectorAll('.admin-table')) {
                const labels=[...table.querySelectorAll('thead th')].map(th=>th.textContent.trim());
                for(const row of table.querySelectorAll('tbody tr'))[...row.cells].forEach((cell,index)=>{
                    const label=cell.colSpan>1?'':labels[index] || '';if(cell.dataset.label!==label)cell.dataset.label=label;
                });
            }
            const pane=matchMedia('(max-width:767px)').matches?[...workspace.querySelectorAll('.admin-detail:not([hidden])')].find(el=>el.getClientRects().length):null;
            if(pane && pane!==lastPane)pane.querySelector('.admin-icon-btn')?.focus({preventScroll:true});
            lastPane=pane;
        }
        document.addEventListener('keydown',event=>{
            if(!lastPane || document.querySelector('dialog[open]') || !document.getElementById('admin-dialog-root').hidden)return;
            if(event.key==='Escape'){event.preventDefault();lastPane.querySelector('.admin-icon-btn')?.click();}
            if(event.key==='Tab') {
                const controls=[...lastPane.querySelectorAll('button:not(:disabled),a[href],input,select,textarea,summary')].filter(el=>el.getClientRects().length && !el.closest('[hidden]'));
                const first=controls[0],last=controls.at(-1);
                if(event.shiftKey && document.activeElement===first){event.preventDefault();last?.focus();}
                else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first?.focus();}
            }
        });
        let queued=false;
        const observer=new MutationObserver(()=>{if(queued)return;queued=true;queueMicrotask(()=>{queued=false;synchronize();});});
        observer.observe(workspace,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected','hidden']});
        synchronize();document.body.classList.add('admin-mobile-ready');
    }
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
})();
