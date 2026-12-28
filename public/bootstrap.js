(async function(){
'use strict';
const load=src=>new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=src;script.onload=resolve;script.onerror=()=>reject(new Error('Could not load '+src));document.body.appendChild(script);});
const hideNotice=()=>{const notice=document.getElementById('startupNotice');if(notice)notice.hidden=true;};
try{
 window.workspaceAuthority=new WorkspaceAuthority();
 // Keep the app inert until the authoritative migration settles, including its
 // supported read-only fallback. A timer must not race a late storage migration.
 await window.workspaceAuthority.initialize();
 for(const src of ['/paper-engine.js','/study-chart.js','/market-clock.js','/market-context.js','/briefing.js','/app.js','/study-journal.js','/ui.js'])await load(src);
 hideNotice();
 document.body.inert=false;
}catch{
 // A partially loaded app cannot safely continue or retry script injection.
 // Keep its controls inert and offer a full reload independently of app code/CSS.
 for(const child of document.body.children)child.inert=true;
 const panel=document.createElement('section');
 panel.id='startupRecovery';panel.setAttribute('role','alert');
 panel.style.cssText='position:fixed;inset:0;z-index:2147483647;display:grid;align-content:center;justify-items:start;gap:16px;padding:clamp(24px,8vw,96px);background:#0b1222;color:#f5f8fc;font:16px/1.6 system-ui,sans-serif;';
 const heading=document.createElement('h1');heading.textContent='Turbo Stocks could not finish starting';heading.style.cssText='margin:0;font-size:clamp(24px,5vw,38px);line-height:1.2;';
 const detail=document.createElement('p');detail.textContent='A required part of the app could not load. Check your connection, then reload.';detail.style.cssText='margin:0;max-width:60ch;overflow-wrap:anywhere;';
 const retry=document.createElement('button');retry.type='button';retry.textContent='Reload Turbo Stocks';retry.style.cssText='min-height:44px;padding:10px 18px;border:2px solid #8cc5ff;border-radius:10px;background:#315ed8;color:white;font:inherit;font-weight:600;cursor:pointer;';
 retry.addEventListener('click',()=>window.location.reload());
 panel.appendChild(heading);panel.appendChild(detail);panel.appendChild(retry);document.body.appendChild(panel);
 hideNotice();document.body.inert=false;retry.focus();
}
})();
