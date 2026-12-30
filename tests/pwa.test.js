const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
test('service worker caches shell only, bypasses APIs and external requests',async () => {
 const handlers={},added=[],put=[];
 const context=vm.createContext({URL,Promise,self:{location:{origin:'https://turbo.test'},addEventListener:(name,handler)=>handlers[name]=handler},
 caches:{open:async()=>({addAll:async files=>added.push(...files),put:async request=>put.push(request),match:async()=>({offline:true})}),keys:async()=>[]},fetch:async()=>({ok:true,clone(){return {};}})});
 vm.runInContext(fs.readFileSync('public/sw.js','utf8'),context);
 let pending;handlers.install({waitUntil:promise=>pending=promise});await pending;
 assert.ok(added.includes('/'));assert.ok(added.includes('/icons/turbo-mark.svg'));assert.ok(added.includes('/study-journal.js'));assert.ok(!added.some(path=>path.startsWith('/api')));
 for (const asset of ['/study-chart.js','/trade-history.js','/vendor/lightweight-charts.js','/vendor/virtual-core.js','/images/manhattan-night.webp','/images/manhattan-dawn.webp','/images/manhattan-day.webp']) {
  assert.ok(added.includes(asset),asset+' should be available offline after installation');
  assert.ok(fs.existsSync('public'+asset),asset+' must ship in the release');
 }
 for (const url of ['https://turbo.test/api/trending-stocks','https://external.test/model.wasm','https://turbo.test/health']) {
  let handled=false;handlers.fetch({request:{method:'GET',url},respondWith:()=>handled=true});assert.equal(handled,false,url);
 }
 let response;handlers.fetch({request:{method:'GET',url:'https://turbo.test/styles.css'},respondWith:p=>response=p,waitUntil:p=>pending=p});await response;await pending;assert.equal(put.length,1);
 context.fetch=async()=>{throw new Error('Offline');};
 handlers.fetch({request:{method:'GET',url:'https://turbo.test/'},respondWith:p=>response=p});assert.equal((await response).offline,true);
});
test('offline shell requests with query parameters use the current release cache and canonical path', async () => {
 const handlers={},lookups=[],opened=[];
 const context=vm.createContext({URL,Promise,self:{location:{origin:'https://turbo.test'},addEventListener:(name,handler)=>handlers[name]=handler},
  caches:{open:async name=>{opened.push(name);return {match:async path=>{lookups.push(path);return {offline:true};}};}},
  fetch:async()=>{throw new Error('Offline');}});
 vm.runInContext(fs.readFileSync('public/sw.js','utf8'),context);
 for(const path of ['/?view=portfolio','/app.js?v=next','/styles.css?theme=dark']) {
  let response;handlers.fetch({request:{method:'GET',url:'https://turbo.test'+path},respondWith:p=>response=p});
  assert.equal((await response).offline,true);
 }
 assert.deepEqual(lookups,['/','/app.js','/styles.css']);
 assert.ok(opened.every(name=>name==='turbo-shell-market-desk-v5'));
});
test('successful query-string shell refreshes replace the canonical offline copy while HTTP failures preserve it', async () => {
 const handlers={},stored=new Map(),fetched=[],written=[];
 const response=(body,ok=true)=>({body,ok,clone(){return response(body,ok);}});
 const keyFor=request=>new URL(typeof request==='string'?request:request.url,'https://turbo.test').href;
 const cache={put:async(request,value)=>{const key=keyFor(request);written.push(key);stored.set(key,value);},match:async request=>stored.get(keyFor(request))};
 const context=vm.createContext({URL,Promise,self:{location:{origin:'https://turbo.test'},addEventListener:(name,handler)=>handlers[name]=handler},
  caches:{open:async()=>cache},fetch:async request=>{fetched.push(request.url);return response('refreshed '+new URL(request.url).pathname);}});
 vm.runInContext(fs.readFileSync('public/sw.js','utf8'),context);
 const request=async path=>{
  let result,pending;
  handlers.fetch({request:{method:'GET',url:'https://turbo.test'+path},respondWith:value=>result=value,waitUntil:value=>pending=value});
  const value=await result;if(pending)await pending;return value;
 };
 for(const path of ['/?view=portfolio','/app.js?v=next','/styles.css?theme=dark','/study-journal.js?v=next']) {
  const canonical=new URL(path,'https://turbo.test').pathname;
  stored.set('https://turbo.test'+canonical,response('installed '+canonical));
  assert.equal((await request(path)).body,'refreshed '+canonical);
 }
 assert.equal(stored.size,4,'query variants must not accumulate separate offline shell entries');
 assert.deepEqual(written,['https://turbo.test/','https://turbo.test/app.js','https://turbo.test/styles.css','https://turbo.test/study-journal.js']);
 assert.equal(fetched[1],'https://turbo.test/app.js?v=next','network request keeps its original query string');
 context.fetch=async()=>response('upstream failure',false);
 assert.equal((await request('/app.js?v=failed')).body,'upstream failure');
 context.fetch=async()=>{throw new Error('Offline');};
 for(const path of ['/?view=other','/app.js?v=other','/styles.css?theme=light','/study-journal.js?v=other']) {
  assert.equal((await request(path)).body,'refreshed '+new URL(path,'https://turbo.test').pathname);
 }
 assert.equal(stored.size,4);
});
test('manifest icons are actual PNG files with declared sizes', () => {
 const manifest=JSON.parse(fs.readFileSync('public/manifest.webmanifest','utf8'));
 for(const icon of manifest.icons) {
  const bytes=fs.readFileSync('public'+icon.src),size=Number(icon.sizes.split('x')[0]);
  assert.equal(bytes.subarray(1,4).toString(),'PNG');
  assert.equal(bytes.readUInt32BE(16),size);assert.equal(bytes.readUInt32BE(20),size);
 }
});
test('release service worker uses a fresh cache and removes prior Turbo Stocks shell caches', async () => {
 const handlers={},deleted=[];
 const context=vm.createContext({URL,Promise,self:{clients:{claim:async()=>{}},location:{origin:'https://turbo.test'},addEventListener:(name,handler)=>handlers[name]=handler},
  caches:{keys:async()=>['turbo-shell-v1.3.1','turbo-shell-v1.3.2','other-app-cache','turbo-shell-v1.3.3','turbo-shell-v1.6.1-search-dialog','turbo-shell-v1.6.1-mobile-data','turbo-shell-v1.6.1-safe-saves','turbo-shell-v1.6.1-quiz-presentation','turbo-shell-v1.6.1-authority','turbo-shell-v1.6.1-dialog-focus','turbo-shell-v1.6.1-watchlist-focus','turbo-shell-2026-11-30-journal','turbo-shell-2026-11-30-tutor','turbo-shell-2026-11-30-backup-repair'],delete:async key=>deleted.push(key)}});
 vm.runInContext(fs.readFileSync('public/sw.js','utf8'),context);
 let pending;handlers.activate({waitUntil:promise=>pending=promise});await pending;
 assert.deepEqual(deleted,['turbo-shell-v1.3.1','turbo-shell-v1.3.2','turbo-shell-v1.3.3','turbo-shell-v1.6.1-search-dialog','turbo-shell-v1.6.1-mobile-data','turbo-shell-v1.6.1-safe-saves','turbo-shell-v1.6.1-quiz-presentation','turbo-shell-v1.6.1-authority','turbo-shell-v1.6.1-dialog-focus','turbo-shell-v1.6.1-watchlist-focus','turbo-shell-2026-11-30-journal','turbo-shell-2026-11-30-tutor','turbo-shell-2026-11-30-backup-repair']);
});


test("activation adopts the first page after clearing only obsolete Turbo Stocks shells",async()=>{
    const handlers={},events=[];
    const context=vm.createContext({URL,Promise,self:{addEventListener:(name,handler)=>{handlers[name]=handler;},
        clients:{claim:async()=>events.push("claimed")}},caches:{
        keys:async()=>["turbo-shell-market-desk-v4","turbo-shell-market-desk-v5","other-site"],
        delete:async name=>events.push("removed "+name)
    }});
    vm.runInContext(fs.readFileSync("public/sw.js","utf8"),context);
    let pending;
    handlers.activate({waitUntil:value=>pending=value});
    await pending;
    assert.deepEqual(events,["removed turbo-shell-market-desk-v4","claimed"]);
});
