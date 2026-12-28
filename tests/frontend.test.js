const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const {harness}=require('./frontend-harness.cjs');
const {session} = require('../public/market-clock');
function datedArticle(title) {
    return {title,link:'https://example.test/story',publishedAt:new Date(Date.now()-1000).toISOString()};
}
function quoteForSession(symbol='AAPL', price=101) {
    const now=Date.now(), market=session(now);
    return {symbol,price,previousPrice:100,currency:"USD",marketTime:new Date(market.isOpen ? now : market.lastCloseAt).toISOString()};
}
test('homepage leads with the briefing and exposes working study, watchlist and practice actions',()=>{
    const html=fs.readFileSync('public/index.html','utf8');
    const home=html.slice(html.indexOf('<section id="home-page"'),html.indexOf('<section id="markets-page"'));
    assert.match(home,/Daily Market Update/);
    for(const fn of ['openDailyBriefing','continueLearning','findSymbol','goToStudyJournal','setWatchlistMode']) assert.ok(home.includes(fn+'('),fn);
    for(const page of ['learn','markets','portfolio'])assert.match(home,new RegExp("showPage\\('"+page+"'\\)"));
    assert.match(home,/fictional sessions/i);
    const h=harness(new Map(),{boot:true});
    h.run('continueLearning()');assert.equal(h.run("selectedLesson.id"),"stocks101");
    h.run('closeLesson();goToStudyJournal()');assert.equal(h.context.location.hash,'#portfolio');
});
test('home daily briefing is on demand and keeps provider data separate from sample trading',async t=>{
    t.mock.method(Date,'now',()=>Date.parse('2026-12-27T17:00:00Z'));
    const html=fs.readFileSync('public/index.html','utf8');
    assert.match(html,/id="dailyBriefModal" class="modal" role="dialog" aria-modal="true"/);
    assert.match(html,/Paper trades use fixed educational sample prices/);
    const h=harness(new Map(),{boot:true});
    const calls=[];
    h.context.fetch=async url=>{
        calls.push(url);
        if(url.includes('trending-stocks'))return Response.json({quotes:[quoteForSession()],source:"Test exchange"});
        return Response.json({articles:[datedArticle("Apple earnings report")],source:"Test news"});
    };
    h.run('showPage("home")');assert.equal(calls.length,0);
    const sample=h.run("stocks.AAPL.price");
    await h.run('openDailyBriefing()');
    assert.deepEqual(calls,["/api/trending-stocks","/api/search?q=stock%20market"]);
    assert.equal(h.run("stocks.AAPL.price"),sample);
    assert.match(h.element('dailyBriefSources').innerHTML,/Test exchange.*Test news/);
    assert.match(h.element('moverDetail').innerHTML,/previous close/);
    assert.match(h.element('moverDetail').innerHTML,/30-minute scenario unavailable/);
    assert.match(h.element('moverNews').innerHTML,/Apple earnings report/);
});
test('daily briefing reports quote and headline availability independently',async t=>{
    t.mock.method(Date,'now',()=>Date.parse('2026-12-27T17:00:00Z'));
    const withQuotes=harness(new Map(),{boot:true});withQuotes.context.fetch=async url=>url.includes('/api/trending-stocks')
        ?Response.json({quotes:[quoteForSession()],fetchedAt:new Date(Date.now()).toISOString(),source:'Test quote provider',expectedSymbols:1})
        :new Response('',{status:503});
    await withQuotes.run('openDailyBriefing()');
    assert.match(withQuotes.element('dailyBriefStatus').textContent,/Quotes: 1 tracked symbol returned/);assert.match(withQuotes.element('dailyBriefStatus').textContent,/Headlines: unavailable/);
    const withNews=harness(new Map(),{boot:true});withNews.context.fetch=async url=>url.includes('/api/trending-stocks')
        ?new Response('',{status:503})
        :Response.json({articles:[datedArticle("Test headline")],source:'Test News'});
    await withNews.run('openDailyBriefing()');
    assert.match(withNews.element('dailyBriefStatus').textContent,/Quotes: unavailable/);assert.match(withNews.element('dailyBriefStatus').textContent,/Headlines: 1 returned/);
});
test('daily briefing shows fast headlines while quotes are pending and can refresh after failure',async t=>{
    t.mock.method(Date,'now',()=>Date.parse('2026-12-27T17:00:00Z'));
    const h=harness(new Map(),{boot:true});
    let finishQuotes,calls=0;
    h.context.fetch=url=>{
        calls++;
        return url.includes('/api/trending-stocks')
            ?new Promise(resolve=>{finishQuotes=resolve;})
            :Promise.resolve(Response.json({articles:[datedArticle("Headline arrived first")],source:'Fixture news'}));
    };
    const loading=h.run('openDailyBriefing()');
    await new Promise(resolve=>setImmediate(resolve));
    assert.match(h.element('dailyBriefStatus').textContent,/Quotes: loading… Headlines: 1 returned/);
    assert.match(h.element('dailyBriefNews').innerHTML,/Headline arrived first/);
    assert.equal(h.element('dailyBriefRefresh').getAttribute('aria-disabled'),'true');
    h.run('refreshDailyBriefing()');
    assert.equal(calls,2,'refresh does not start duplicate requests while loading');
    finishQuotes(new Response('',{status:503}));
    await loading;
    assert.equal(h.element('dailyBriefRefresh').getAttribute('aria-disabled'),'false');
    h.context.fetch=async url=>url.includes('/api/trending-stocks')?Response.json({quotes:[
        {...quoteForSession('AAPL'),marketTime:'bad',estimate30m:{move:null,low:null,high:null}},
        quoteForSession("NVDA")
    ]}):new Response('',{status:503});
    await h.run('refreshDailyBriefing()');
    assert.match(h.element("dailyBriefMovers").innerHTML,/NVDA/);
    assert.match(h.element("dailyBriefMovers").innerHTML,/\+1\.00%/);
    assert.doesNotMatch(h.element("dailyBriefMovers").innerHTML,/AAPL/);
    assert.match(h.element('moverDetail').innerHTML,/scenario unavailable/);
    const excluded=h.element('dailyBriefExcluded').innerHTML;
    assert.match(excluded,/AAPL.*Time unavailable/);
    assert.doesNotMatch(excluded,/previous close|Invalid Date/);
});
test('reopening the daily briefing ignores older responses and keeps the reader focus',async t=>{
    t.mock.method(Date,'now',()=>Date.parse('2026-12-27T17:00:00Z'));
    const h=harness(new Map(),{boot:true}),pending=[];
    let focusCount=0;
    h.element('dailyBriefModal').querySelector=()=>({focus(){focusCount++;}});
    h.context.fetch=()=>new Promise(resolve=>pending.push(resolve));
    h.element('dailyBriefSources').innerHTML='Sources: old provider';
    const oldRequest=h.run('openDailyBriefing()');
    assert.equal(focusCount,1);
    assert.match(h.element('dailyBriefSources').innerHTML,/Waiting for providers/);
    h.run('closeDailyBriefing()');
    const currentRequest=h.run('openDailyBriefing()');
    pending[2](Response.json({quotes:[quoteForSession()],source:'Current provider'}));
    pending[3](Response.json({articles:[datedArticle("Current Apple headline")],source:'Current news'}));
    await currentRequest;
    assert.equal(focusCount,2,'finishing a request must not move keyboard focus');
    assert.match(h.element('dailyBriefSources').innerHTML,/Current provider/);
    assert.equal((h.element('dailyBriefMovers').innerHTML.match(/data-mover="AAPL"/g)||[]).length,1,'one quote is shown once');
    pending[0](Response.json({quotes:[quoteForSession('NVDA')],source:'Old provider'}));
    pending[1](Response.json({articles:[datedArticle("Stale headline")],source:'Old news'}));
    await oldRequest;
    assert.match(h.element('dailyBriefSources').innerHTML,/Current provider/);
    assert.doesNotMatch(h.element('dailyBriefSources').innerHTML,/Old provider/);
    assert.match(h.element('dailyBriefNews').innerHTML,/Current Apple headline/);
});
test('daily briefing recovers independently from malformed providers and counts usable unique records',async t=>{
    t.mock.method(Date,'now',()=>Date.parse('2026-12-27T17:00:00Z'));
    const h=harness(new Map(),{boot:true});
    h.context.fetch=async url=>url.includes('/api/trending-stocks')?Response.json(null):Response.json({articles:[null,datedArticle('Usable headline'),{title:"Missing source"}]});
    await h.run('openDailyBriefing()');
    assert.match(h.element('dailyBriefStatus').textContent,/Quotes: unavailable/);
    assert.match(h.element('dailyBriefStatus').textContent,/Headlines: 1 returned/);
    assert.match(h.element('dailyBriefNews').innerHTML,/Usable headline/);
    h.context.fetch=async url=>url.includes('/api/trending-stocks')?Response.json({quotes:[null,quoteForSession(),quoteForSession(),{symbol:'MSFT',change:null},quoteForSession('NVDA',99)]}):Response.json({articles:null});
    await h.run('openDailyBriefing()');
    assert.match(h.element('dailyBriefStatus').textContent,/Quotes: 2 tracked symbols returned/);
    assert.match(h.element('dailyBriefStatus').textContent,/Headlines: unavailable/);
    assert.equal((h.element('dailyBriefMovers').innerHTML.match(/data-mover=/g)||[]).length,2);
});
async function signup(h,email='student@example.com') {
    h.element('profileName').value='Student';h.element('profileEmail').value=email;h.element('profilePassword').value='unique-demo-pass';h.element('profilePassword2').value='unique-demo-pass';h.run('authMode="signup"');await h.run('submitAuth()');
    assert.equal(h.store.get('novaSession'),email,h.element('authError').textContent);
}
test('full DOMContentLoaded initialization finishes with all expected assets and controls',()=>{
    const h=harness(new Map(),{boot:true});assert.equal(h.context.location.hash,'#home');assert.equal(h.element('orderSymbol').children.length,h.run('Object.keys(stocks).length'));assert.match(h.element('portfolioValue').textContent,/100,000/);
});
test('signup, wrong password, signin, signout and restored session',async()=>{
    const h=harness(new Map(),{boot:true});await signup(h);
    assert.match(JSON.parse(h.store.get('novaUsers'))['student@example.com'].passwordHash,/^pbkdf2\$/);
    h.run('signOut()');assert.equal(h.store.has('novaSession'),false);
    h.run('authMode="signin"');h.element('profilePassword').value='wrong-password';await h.run('submitAuth()');assert.equal(h.element('authError').textContent,'Incorrect password.');
    h.element('profilePassword').value='unique-demo-pass';await h.run('submitAuth()');assert.equal(h.store.get('novaSession'),'student@example.com');assert.equal(harness(h.store).run('profile.email'),'student@example.com');
});
test('sign-in uses a native form and local sign-out never claims success after storage failure',async()=>{
    const h=harness(new Map(),{boot:true}),html=fs.readFileSync('public/index.html','utf8');
    assert.match(html,/<form id="localAuthForm">[\s\S]*id="profileEmail"[\s\S]*id="profilePassword"[\s\S]*id="authSubmit"[^>]*type="submit"/);
    h.run('setAuthMode("signin")');assert.equal(h.element('profileName').required,false);assert.equal(h.element('profilePassword2').required,false);
    await signup(h);h.storage.removeItem=()=>{throw new Error('Blocked')};h.run('signOut()');
    assert.equal(h.store.get('novaSession'),'student@example.com');assert.equal(h.run('profile.email'),'student@example.com');assert.match(h.element('storageStatus').textContent,/still active/);
});
test('password visibility is accessible, reset on mode change and close, and sign-in shows progress',async()=>{
    const h=harness(new Map(),{boot:true});
    h.run('setAuthMode("signin")');h.element('profilePassword').type='password';
    h.run('toggleAuthPasswordVisibility("profilePassword")');assert.equal(h.element('profilePassword').type,'text');assert.equal(h.element('authPasswordToggle').textContent,'Hide');
    h.run('setAuthMode("signup")');assert.equal(h.element('profilePassword').type,'password');assert.equal(h.element('confirmPasswordField').hidden,false);assert.equal(h.element('authPasswordConfirmToggle').hidden,false);
    h.element('profilePassword2').type='password';h.run('toggleAuthPasswordVisibility("profilePassword2")');assert.equal(h.element('profilePassword2').type,'text');
    h.element('profilePassword').value='sensitive-demo-value';h.element('profilePassword2').value='sensitive-demo-value';h.run('closeAuth()');assert.equal(h.element('profilePassword').value,'');assert.equal(h.element('profilePassword2').value,'');assert.equal(h.element('profilePassword2').type,'password');
    await signup(h);h.run('signOut()');h.run('setAuthMode("signin")');h.element('profileEmail').value='student@example.com';h.element('profilePassword').value='unique-demo-pass';
    const pending=h.run('submitAuth()');assert.equal(h.element('authSubmit').disabled,true);assert.equal(h.element('authSubmit').textContent,'Signing in…');await pending;
    assert.equal(h.element('authSubmit').disabled,false);assert.equal(h.element('authSubmit').textContent,'Sign in');assert.equal(h.store.get('novaSession'),'student@example.com');
});
test('blocked storage no longer crashes startup or tutor',async()=>{
    const h=harness(new Map(),{blocked:true,boot:true});assert.equal(h.run('storageUnavailable'),true);assert.equal(h.element('storageStatus').hidden,false);
    h.element('rememberTutorChat').checked=true;await h.run('sendAI("Explain dividends")');assert.equal(h.run('tutorIsGenerating'),false);assert.equal(h.element('aiSend').disabled,false);assert.match(h.run('chatHistory.at(-1).content'),/Dividends/);
});
test('damaged stored account is preserved and ordinary saves blocked until explicit reset',()=>{
    const store=new Map([['novaGuestAccount',JSON.stringify({cash:-100,positions:{},history:[],watchlist:[]})]]);const h=harness(store,{boot:true});assert.equal(h.run('portfolioRecovery'),true);
    assert.throws(()=>h.run('saveEverything()'),/damaged/);assert.equal(JSON.parse(store.get('novaGuestAccount')).cash,-100);
    h.run('resetPaperAccount()');assert.equal(h.run('portfolioRecovery'),false);assert.equal(JSON.parse(store.get('turboGuestStateV2')).account.cash,100000);
});
test('guest order saves atomically and failed write rolls back memory',()=>{
    const h=harness(new Map(),{boot:true});h.element('orderSymbol').value='AAPL';h.element('orderSide').value='BUY';h.element('orderShares').value='1';
    h.run('submitPaperOrder({preventDefault(){}})');assert.equal(JSON.parse(h.store.get('turboGuestStateV2')).account.cash,99745);assert.equal(h.store.has('novaGuestAccount'),false);
    h.storage.setItem=()=>{throw new Error('Quota exceeded');};h.run('submitPaperOrder({preventDefault(){}})');assert.equal(h.run('account.cash'),99745);assert.match(h.element('orderStatus').textContent,/not placed/);
});
test('stale tab cannot overwrite portfolio changes or switch the active profile',async()=>{
    const store=new Map();const first=harness(store);const second=harness(store);
    await first.run('withAppDataLock(()=>{account=PaperEngine.execute(account,"AAPL","BUY",1,255);saveEverything();})');
    assert.throws(()=>second.run('saveEverything()'),/another tab/);
    await signup(first);assert.throws(()=>second.run('saveEverything()'),/another tab/);
    const saved=store.get('novaUsers');second.run('saveBeforeTabCloses()');assert.equal(store.get('novaUsers'),saved);
});
test('switching profiles clears old chat and uses separate tutor/note keys',async()=>{
    const h=harness(new Map(),{boot:true});await signup(h,'first@example.com');h.element('rememberTutorChat').checked=true;h.run('setTutorHistoryPreference()');await h.run('sendAI("Explain dividends")');
    await h.run('withAppDataLock(()=>{communityNotes=[{id:"note-1",symbol:"AAPL",source:"Other",tone:"unverified",claim:"first profile",createdAt:new Date().toISOString()}];setLocal(workspaceKey("turboCommunityNotes"),JSON.stringify(communityNotes));})');
    await signup(h,'second@example.com');assert.equal(h.run('chatHistory.length'),0);assert.equal(h.run('communityNotes.length'),0);assert.equal(h.run('account.history.length'),0);
    assert.ok(h.store.has('turboTutorHistory:first%40example.com'));assert.equal(h.store.has('turboTutorHistory:second%40example.com'),false);
});
test('corrupt chat/note shapes are ignored without startup crash',()=>{
    const store=new Map([['turboRememberTutor','true'],['turboTutorHistory','{}'],['turboCommunityNotes','{}']]);const h=harness(store,{boot:true});assert.equal(h.run('chatHistory.length'),0);assert.equal(h.run('communityNotes.length'),0);
});
test('auth validation and unavailable crypto errors remain actionable',async()=>{
    const h=harness();h.element('profileEmail').value='invalid';await h.run('submitAuth()');assert.match(h.element('authError').textContent,/valid email/);
    h.element('profileEmail').value='student@example.com';h.element('profilePassword').value='unique-demo-pass';h.context.crypto={};await h.run('submitAuth()');assert.match(h.element('authError').textContent,/HTTPS/);assert.equal(h.element('authSubmit').disabled,false);
});
test('quiz scoring persists and failed save rolls back completion',()=>{
    const h=harness();h.run('openLesson(lessons[0].id)');h.context.document.querySelector=selector=>({value:h.run(`selectedLesson.quiz[${selector.match(/quiz(\d+)/)[1]}].answer`)});
    h.run('submitQuiz()');assert.equal(h.run('lessonProgress[lessons[0].id].percent'),100);assert.ok(JSON.parse(h.store.get('turboGuestStateV2')).lessonProgress);
    h.run('openLesson(lessons[1].id)');h.storage.setItem=()=>{throw new Error('Full');};h.run('submitQuiz()');assert.equal(h.run('lessonProgress[lessons[1].id]'),undefined);assert.match(h.element('quizResult').textContent,/storage/);
});
test('tutor provider failures restore controls and identify absence of current sources',async()=>{
    const h=harness();await h.run('sendAI("What is the stock price today?")');assert.equal(h.element('aiSend').disabled,false);assert.match(h.run('chatHistory.at(-1).content'),/No current news sources/);
    h.run('addChatMessage=()=>{throw new Error("UI failed")};');await h.run('sendAI("Explain dividends")');assert.equal(h.run('tutorIsGenerating'),false);assert.match(h.element('tutorStatus').textContent,/try again/);
});
test('unsupported GPU visibly preserves built-in tutoring',async()=>{
    const h=harness();await h.run('enableLocalAI()');assert.match(h.element('tutorStatus').textContent,/built-in tutor still works/);
});
test('page navigation and all inline handlers refer to defined functions',()=>{
    const h=harness(),html=fs.readFileSync('public/index.html','utf8');const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
    for(const match of html.matchAll(/(?:onclick|oninput|onchange|onkeydown|onsubmit)="([\s\S]*?)"/g))for(const f of match[1].matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g))if(!['if'].includes(f[1]))assert.equal(h.run(`typeof ${f[1]}`),'function',f[1]);
    for(const page of ['home','markets','trending','portfolio','learn','news','other','community','copyright','ai']){h.run(`showPage("${page}")`);assert.equal(h.context.location.hash,`#${page}`);assert.equal(h.element(`${page}-page`).classList.contains('active'),true);}
    h.run('showPage("unknown")');assert.equal(h.context.location.hash,'#home');
});
test('signup rejects a concurrent authoritative change without losing unrelated profiles and allows retry',async()=>{
    const h=harness();h.element('profileName').value='Student';h.element('profileEmail').value='student@example.com';h.element('profilePassword').value='unique-demo-pass';h.element('profilePassword2').value='unique-demo-pass';
    h.run('authMode="signup";originalHash=hashPassword;hashPassword=()=>new Promise(resolve=>{authRelease=resolve});');const pending=h.run('submitAuth()');
    h.run('setAuthMode("signin")');assert.equal(h.run('authMode'),'signup');
    const other={name:'Other',email:'other@example.com',passwordHash:'demo-other-hash',account:{cash:100000,positions:{},history:[],watchlist:[]},lessonProgress:{}};
    const outside=harness(h.store);outside.authority.commit(outside.authority.load().revision,{novaUsers:JSON.stringify({'other@example.com':other})});h.run('authRelease("demo-test-hash")');await pending;
    assert.match(h.element('authError').textContent,/changed before commit/);assert.ok(JSON.parse(h.store.get('novaUsers'))['other@example.com']);
    h.run('hashPassword=originalHash');await h.run('submitAuth()');
    const users=JSON.parse(h.store.get('novaUsers'));assert.ok(users['other@example.com']);assert.ok(users['student@example.com']);
});
test('malformed profile records cannot be silently discarded by subsequent writes',()=>{
    const store=new Map([['novaUsers',JSON.stringify({'damaged@example.com':null})]]);const h=harness(store);
    assert.equal(h.run('usersRecovery'),true);assert.throws(()=>h.run('saveUsers({})'),/damaged/);assert.equal(store.get('novaUsers'),'{"damaged@example.com":null}');
});
test('profile switch discards pending tutor reply instead of saving it to another profile',async()=>{
    const h=harness();h.run('searchTutorWeb=()=>new Promise(resolve=>{finishNews=resolve});');const pending=h.run('sendAI("What happened in markets today?")');
    await Promise.resolve();
    h.run('generationEpoch++;chatHistory=[];finishNews({articles:[],fetchedAt:""})');await pending;
    assert.equal(h.run('chatHistory.length'),0);assert.equal(h.element('aiSend').disabled,false);assert.equal(h.run('tutorIsGenerating'),false);
});
test('legacy SHA-256 profile upgrades its hash on successful signin',async()=>{
    const h=harness();const hash=await h.run('hashPassword("unique-demo-pass","legacy@example.com","legacy")');
    h.store.set('novaUsers',JSON.stringify({'legacy@example.com':{name:'Legacy',email:'legacy@example.com',passwordHash:hash,account:{cash:100000,positions:{},history:[],watchlist:[]},lessonProgress:{}}}));
    h.element('profileEmail').value='legacy@example.com';h.element('profilePassword').value='unique-demo-pass';await h.run('submitAuth()');assert.match(JSON.parse(h.store.get('novaUsers'))['legacy@example.com'].passwordHash,/^pbkdf2\$/);
});
test('passed lesson stays completed after a later failed practice attempt',()=>{
    const h=harness();h.run('openLesson(lessons[0].id)');h.context.document.querySelector=selector=>({value:h.run(`selectedLesson.quiz[${selector.match(/quiz(\d+)/)[1]}].answer`)});h.run('submitQuiz()');
    h.context.document.querySelector=()=>null;h.run('submitQuiz()');assert.equal(h.run('lessonProgress[lessons[0].id].completed'),true);assert.equal(h.run('lessonProgress[lessons[0].id].percent'),0);
});

test('backup import validates, previews, replaces only app keys and preserves unrelated storage',async()=>{
    const store=new Map([['novaTheme','dark'],['otherAppKey','keep']]);const h=harness(store,{boot:true});
    const state={account:{cash:81234,positions:{},history:[],watchlist:[]},lessonProgress:{}};
    const payload={product:'Turbo Stocks',formatVersion:1,data:{turboGuestStateV2:JSON.stringify(state)}};
    h.element('backupImportFile').files=[{size:100,text:async()=>JSON.stringify(payload)}];
    await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
    assert.equal(store.has('novaTheme'),false);assert.equal(store.get('otherAppKey'),'keep');assert.equal(h.run('account.cash'),81234);
    assert.match(h.element('backupStatus').textContent,/Backup imported/);
});

test('valid backup replacement can preview damaged saved profiles without parsing them as valid data',async()=>{
    for(const damaged of ['{broken','null','[]','{"invalid@example.test":{"name":"Damaged"}}']) {
        const store=new Map([['novaUsers',damaged],['otherAppKey','keep']]);const h=harness(store,{boot:true});
        const payload={product:'Turbo Stocks',formatVersion:1,data:{novaTheme:'light'}};
        let preview='';h.context.confirm=message=>{preview=message;return true;};
        h.element('backupImportFile').files=[{size:100,text:async()=>JSON.stringify(payload)}];
        await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
        assert.match(preview,/unknown \(damaged saved profile data\)/);assert.match(preview,/Export a backup first/);
        assert.equal(store.has('novaUsers'),false);assert.equal(store.get('novaTheme'),'light');assert.equal(store.get('otherAppKey'),'keep');
        assert.match(h.element('backupStatus').textContent,/Backup imported/);
        assert.equal(h.run('usersRecovery'),false,'valid replacement clears the previous recovery block');
        await h.run('withAppDataLock(()=>saveUsers({"recovered@example.test":{name:"Recovered",email:"recovered@example.test",passwordHash:null,account:defaultAccount(),lessonProgress:{}}}))');
        assert.equal(JSON.parse(store.get('novaUsers'))['recovered@example.test'].name,'Recovered','profile collection can be saved after recovery');
    }
});

test('cancelling a replacement preview retains the original damaged profile records',async()=>{
    const store=new Map([['novaUsers','{broken'],['novaTheme','dark']]);const h=harness(store,{boot:true});
    h.context.confirm=()=>false;
    h.element('backupImportFile').files=[{size:100,text:async()=>JSON.stringify({product:'Turbo Stocks',formatVersion:1,data:{novaTheme:'light'}})}];
    await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
    assert.equal(store.get('novaUsers'),'{broken');assert.equal(store.get('novaTheme'),'dark');
    assert.doesNotMatch(h.element('backupStatus').textContent,/Backup imported/);
});

test('a fresh workspace backup round-trips only after explicit empty replacement confirmation',async()=>{
    const store=new Map([['otherAppKey','keep']]);const h=harness(store,{boot:true});
    h.run('downloadJSON=payload=>{window.exportedBackup=payload};');
    await h.run('exportLocalBackup()');
    const payload=JSON.stringify(h.context.exportedBackup);
    assert.deepEqual(JSON.parse(payload).data,{});
    await h.run('withAppDataLock(()=>setLocal("novaTheme","dark"),{scope:"none"})');
    let preview='';h.context.confirm=message=>{preview=message;return false;};
    const input=h.element('backupImportFile');input.files=[{size:payload.length,text:async()=>payload}];
    await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
    assert.match(preview,/This backup is empty/);assert.match(preview,/removes all saved Turbo Stocks data/);
    assert.equal(store.get('novaTheme'),'dark');
    h.context.confirm=()=>true;
    await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
    assert.equal(store.has('novaTheme'),false);assert.equal(store.get('otherAppKey'),'keep');
    assert.equal(h.run('account.cash'),100000);assert.equal(h.run('profile'),null);
    assert.match(h.element('backupStatus').textContent,/Backup imported/);
});

test('invalid backup does not change saved browser data',async()=>{
    const store=new Map([['novaSession','keep@example.com'],['turboGuestStateV2','unchanged']]);const h=harness(store);
    h.element('backupImportFile').files=[{size:30,text:async()=>JSON.stringify({product:'Wrong',formatVersion:1,data:{novaSession:'x'}})}];
    await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
    assert.equal(store.get('novaSession'),'keep@example.com');assert.equal(store.get('turboGuestStateV2'),'unchanged');assert.match(h.element('backupStatus').textContent,/Import failed/);
});

test('backup import reports failed writes and verifies restoration of the previous data',async()=>{
    const store=new Map([['novaTheme','dark']]);const h=harness(store);
    const payload={product:'Turbo Stocks',formatVersion:1,data:{novaTheme:'light'}};
    h.element('backupImportFile').files=[{size:50,text:async()=>JSON.stringify(payload)}];
    const originalSet=h.storage.setItem;let failed=false;h.storage.setItem=(key,value)=>{if(key==='novaTheme'&&!failed){failed=true;throw new Error('Quota exceeded');}return originalSet(key,value);};
    await h.run('importLocalBackup(document.getElementById("backupImportFile"))');
    assert.equal(store.get('novaTheme'),'dark');assert.match(h.element('backupStatus').textContent,/unchanged/);
});

test('backup import rejects unknown prefixed keys, unsafe properties and bad cross references',()=>{
    const h=harness();
    for(const data of [
        {turboMalicious:'{}'},
        {novaUsers:'{"__proto__":{"email":"attacker@example.com"}}'},
        {novaSession:'missing@example.com'}
    ]) assert.throws(()=>h.run(`validateBackup(JSON.parse(${JSON.stringify(JSON.stringify({product:'Turbo Stocks',formatVersion:1,data}))}))`));
});

test('backup import rejects unsupported portfolio symbols and malformed profile hashes',()=>{
    const h=harness();
    const unknownSymbol={product:'Turbo Stocks',formatVersion:1,data:{turboGuestStateV2:JSON.stringify({account:{cash:1,positions:{FAKE:{shares:1,averagePrice:1}},history:[],watchlist:[]},lessonProgress:{}})}};
    assert.throws(()=>h.run(`validateBackup(JSON.parse(${JSON.stringify(JSON.stringify(unknownSymbol))}))`),/unsupported sample symbol/);
    const user={name:'Student',email:'student@example.com',passwordHash:'not-a-hash',account:{cash:100000,positions:{},history:[],watchlist:[]},lessonProgress:{}};
    const badHash={product:'Turbo Stocks',formatVersion:1,data:{novaUsers:JSON.stringify({'student@example.com':user})}};
    assert.throws(()=>h.run(`validateBackup(JSON.parse(${JSON.stringify(JSON.stringify(badHash))}))`),/password data/);
});

test('other tabs cannot save while an import lock is active',()=>{
    const h=harness(new Map(),{boot:true});
    h.store.set('__turboStocksBackupImport',JSON.stringify({token:'importing',expiresAt:Date.now()+60000}));
    assert.throws(()=>h.run('saveEverything()'),/backup import is running/);
});

test('watchlist detail and full-position close update saved simulated records',()=>{
    const h=harness(new Map(),{boot:true});h.run('withAppDataLock(()=>{account.watchlist=[];saveEverything();});toggleWatchlist("AAPL")');assert.ok(JSON.parse(h.store.get('turboGuestStateV2')).account.watchlist.includes('AAPL'));
    h.run('openStock("AAPL")');assert.match(h.element('stockDetail').innerHTML,/Apple/);
    h.run('withAppDataLock(()=>{account=PaperEngine.execute(account,"AAPL","BUY",2,stocks.AAPL.price);saveEverything();});renderPortfolio();closePosition("AAPL")');
    const saved=JSON.parse(h.store.get('turboGuestStateV2')).account;assert.equal(saved.positions.AAPL,undefined);assert.equal(saved.history[0].side,'SELL');assert.equal(saved.history[0].shares,2);
});

test('portfolio presents sample-price cost basis, P/L and textual cash-inclusive allocation',()=>{
    const h=harness(new Map(),{boot:true});
    assert.match(h.element('portfolioConcentration').textContent,/currently holds virtual cash/);
    h.run('account=PaperEngine.execute(account,"AAPL","BUY",2,250);renderPortfolio()');
    assert.equal(h.element('portfolioValue').textContent,'$100,010.00');
    assert.equal(h.element('holdingsCostBasis').textContent,'$500.00');
    assert.equal(h.element('unrealizedPnl').textContent,'+$10.00');
    assert.equal(h.element('allocationLegend').children.length,2);
    assert.match(h.element('positions').innerHTML,/Fixed sample/);
    assert.match(h.element('portfolioPerformance').textContent,/fixed educational sample prices/);
    assert.match(h.element('portfolioConcentration').textContent,/AAPL.*100% of invested holdings and 0\.5% of the account including virtual cash/);
});

test('cash and position weights retain small fractional holdings and handle an empty account',()=>{
    const h=harness(new Map(),{boot:true});
    assert.equal(h.run('allocationShare(0,0)'),'—');
    assert.equal(h.run('allocationShare(0,100)'),'0%');
    assert.equal(h.run('allocationShare(100,100)'),'100%');
    assert.equal(h.run('allocationShare(1,1000)'),'0.1%');
    assert.equal(h.run('allocationShare(50,100000)'),'<0.1%');
    assert.equal(h.run('allocationShare(99950,100000)'),'>99.9%');
    h.run('account=PaperEngine.execute(account,"AAPL","BUY",0.000001,255);renderPortfolio()');
    assert.match(h.element('portfolioConcentration').textContent,/<0\.1% of the account/);
});

test('learning paths preserve existing ids and every lesson has an objective and explanation',()=>{
    const h=harness(new Map(),{boot:true});
    assert.equal(h.run('["stocks101","marketcap","pe","candlesticks","rsi","orders","risk"].every(id=>lessons.some(lesson=>lesson.id===id))'),true);
    assert.equal(h.run('lessons.every(lesson=>lessonDetails[lesson.id]?.objective && lessonDetails[lesson.id]?.explanation)'),true);
    assert.equal(h.run('learningPaths.length'),4);
    h.run('startLearningPath("charts")');
    assert.equal(h.run('selectedLesson.id'),'candlesticks');
    assert.match(h.element('lessonObjective').textContent,/open, high, low, and close/i);
});

test('new tutor topics use verified guide handling and assistant mode labels are exposed',()=>{
    const h=harness();
    assert.equal(h.run('shouldUseVerifiedGuide("Quiz me about moving averages")'),true);
    assert.equal(h.run('shouldUseVerifiedGuide("Explain slippage and fees")'),true);
    assert.equal(h.run('shouldUseVerifiedGuide("How should I use AI safely?")'),true);
    const bubble=h.run('addChatMessage("assistant","Example answer",[],"Built-in study guide")');
    assert.equal(bubble.children.at(-1).textContent,'Built-in study guide');
});

test('device preview controls are only placed in the Other page',()=>{
    const html=fs.readFileSync('public/index.html','utf8');
    const toolbar=html.match(/<div class="device-toolbar"[\s\S]*?<\/div>\s*<\/section>/);
    assert.ok(toolbar);
    const other=html.indexOf('<section id="other-page"');
    const community=html.indexOf('<section id="community-page"');
    assert.ok(toolbar.index>other && toolbar.index<community);
    assert.equal((html.match(/class="device-toolbar"/g)||[]).length,1);
    const h=harness(new Map(),{boot:true});
    h.run('setDevicePreview("phone",document.querySelector(".device-options button[data-device=phone]"))');
    assert.equal(h.run('document.body.classList.contains("preview-phone")'),true);
});

test('watchlist can sort without changing its saved symbol order',()=>{
    const h=harness(new Map(),{boot:true});
    h.run('withAppDataLock(()=>{account.watchlist=["TSLA","AAPL","NVDA"];saveEverything();})');
    h.element('watchlistSort').value='symbol';h.run('renderWatchlist()');
    const markup=h.element('homeWatchlist').innerHTML;
    assert.ok(markup.indexOf('AAPL')<markup.indexOf('NVDA')&&markup.indexOf('NVDA')<markup.indexOf('TSLA'));
    assert.deepEqual(Array.from(h.run('account.watchlist')),['TSLA','AAPL','NVDA']);
    h.element('watchlistSort').value='change-desc';h.run('renderWatchlist()');
    assert.ok(h.element('homeWatchlist').innerHTML.indexOf('TSLA')<h.element('homeWatchlist').innerHTML.indexOf('NVDA'));
});

test('search finds lesson descriptions, announces empty results, clears and focuses destinations',()=>{
    const h=harness(new Map(),{boot:true});
    h.element('globalSearch').value='aapl';h.run('globalSearch()');
    assert.match(h.element('searchStatus').textContent,/1 result/);
    assert.equal(h.element('searchResults').getAttribute('aria-hidden'),'false');
    h.run('runSearchResult(0)');
    assert.equal(h.element('markets-page').classList.contains('active'),true);
    assert.equal(h.context.document.activeElement,h.element('main-content'));
    assert.equal(h.element('searchResults').getAttribute('aria-hidden'),'true');
    // The query below is selected from a description, independent of lesson titles.
    h.run('document.getElementById("globalSearch").value=lessons[0].description;globalSearch()');
    assert.ok(h.run('searchResultActions.length')>0);
    h.element('globalSearch').value='no-such-topic-12345';h.run('globalSearch()');
    assert.match(h.element('searchStatus').textContent,/No results/);
    assert.equal(h.run('searchResultActions.length'),0);
    h.run('clearGlobalSearch()');
    assert.equal(h.element('globalSearch').value,'');
    assert.equal(h.element('clearSearch').hidden,true);
    assert.equal(h.context.document.activeElement,h.element('globalSearch'));
    assert.equal(h.element('searchResults').style.display,'none');
});

test('dialog Escape closes only the active dialog and restores its opener',async()=>{
    const h=harness(new Map(),{boot:true});
    const opener=h.element('profileButton');opener.focus();h.run('openAuth()');
    assert.equal(h.element('authModal').getAttribute('aria-hidden'),'false');
    assert.equal(h.context.document.body.classList.contains('dialog-open'),true);
    h.element('profilePassword').value='untouched';
    h.run('openLesson("stocks101")');
    const escape=()=>{let prevented=false;for(const fn of h.events.get('keydown'))fn({key:'Escape',preventDefault(){prevented=true;}});return prevented;};
    assert.equal(escape(),true);
    assert.equal(h.element('lessonModal').classList.contains('open'),false);
    assert.equal(h.element('authModal').classList.contains('open'),true);
    assert.equal(h.element('profilePassword').value,'untouched');
    assert.equal(h.context.document.body.classList.contains('dialog-open'),true);
    assert.equal(escape(),true);
    assert.equal(h.context.document.activeElement,opener);
    assert.equal(h.context.document.body.classList.contains('dialog-open'),false);
    assert.equal(h.element('authModal').getAttribute('aria-hidden'),'true');
    opener.focus();await h.run('openDailyBriefing()');
    assert.equal(escape(),true);
    assert.equal(h.element('dailyBriefModal').classList.contains('open'),false);
    assert.equal(h.context.document.activeElement,opener);
});

test('dialogs follow opening order and an underlying close preserves the newer dialog focus',()=>{
    const h=harness(new Map(),{boot:true});
    h.element('profileButton').focus();h.run('openLesson("stocks101");openAuth()');
    const active=h.context.document.activeElement;
    assert.equal(h.run('getTopDialog().id'),'authModal');
    assert.equal(h.element('lessonModal').getAttribute('aria-hidden'),'true');
    h.run('closeLesson()');
    assert.equal(h.context.document.activeElement,active);
    assert.equal(h.run('getTopDialog().id'),'authModal');
    for(const fn of h.events.get('keydown'))fn({key:'Escape',preventDefault(){}});
    assert.equal(h.run('getTopDialog()'),null);
    assert.equal(h.context.document.body.classList.contains('dialog-open'),false);
});

test('Tab returns escaped focus to the newest dialog and wraps in both directions',()=>{
    const h=harness(new Map(),{boot:true});
    h.run('openLesson("stocks101");openAuth()');
    const modal=h.element('authModal'),first=h.element('profileEmail'),last=h.element('authSubmit');
    modal.children=[first,last];modal.querySelectorAll=()=>[first,last];
    const tab=shiftKey=>{let prevented=false;for(const fn of h.events.get('keydown'))fn({key:'Tab',shiftKey,preventDefault(){prevented=true;}});assert.equal(prevented,true);};
    h.element('main-content').focus();tab(false);assert.equal(h.context.document.activeElement,first);
    tab(true);assert.equal(h.context.document.activeElement,last);
    tab(false);assert.equal(h.context.document.activeElement,first);
});

test('dialog isolation preserves previously inert content and restores background controls',()=>{
    const h=harness(),main=h.element('main-content'),existing=h.element('storageStatus');
    existing.inert=true;
    h.context.document.body.children=[main,existing,h.element('authModal'),h.element('lessonModal')];
    h.run('openLesson("stocks101")');
    assert.equal(main.inert,true);assert.equal(h.element('lessonModal').inert,false);
    h.run('openAuth()');
    assert.equal(h.element('lessonModal').inert,true);assert.equal(h.element('authModal').inert,false);
    h.run('closeAuth()');
    assert.equal(h.element('lessonModal').inert,false);assert.equal(main.inert,true);
    h.run('closeLesson()');
    assert.equal(main.inert,false);assert.equal(existing.inert,true);
});

test('page shortcuts continue keyboard focus at their visible destination',()=>{
    const h=harness(),opener=h.element('learn-page');
    opener.focus();opener.getClientRects=()=>[];
    h.run('showPage("portfolio")');
    assert.equal(h.context.document.activeElement,h.element('main-content'));
    h.element('profileButton').focus();h.run('showPage("learn")');
    assert.equal(h.context.document.activeElement,h.element('profileButton'),'visible navigation controls keep their focus');
});

test('profile popup announces its state, opens at its first action and closes with Escape',async()=>{
    const h=harness(new Map(),{boot:true});await signup(h);
    h.element('profileMenu').hidden=true;h.run('handleProfileClick()');
    assert.equal(h.element('profileMenu').hidden,false);
    assert.equal(h.element('profileButton').getAttribute('aria-expanded'),'true');
    for(const fn of h.events.get('keydown'))fn({key:'Escape',preventDefault(){}});
    assert.equal(h.element('profileMenu').hidden,true);
    assert.equal(h.element('profileButton').getAttribute('aria-expanded'),'false');
    assert.equal(h.context.document.activeElement,h.element('profileButton'));
});

test('quick tutor closes with Escape and returns focus to its launcher',()=>{
    const h=harness(new Map(),{boot:true});
    h.element('mobileMoreMenu').hidden=true;
    h.run('toggleMiniTutor(true)');
    assert.equal(h.context.document.activeElement,h.element('miniTutorInput'));
    const escape=target=>{for(const fn of h.events.get('keydown'))fn({key:'Escape',target,preventDefault(){}});};
    h.element('globalSearch').focus();escape(h.element('globalSearch'));
    assert.equal(h.element('miniTutorPanel').hidden,false,'Escape elsewhere does not steal focus into the tutor');
    h.element('miniTutorInput').closest=()=>h.element('miniTutorPanel');
    h.element('miniTutorInput').focus();escape(h.element('miniTutorInput'));
    assert.equal(h.element('miniTutorPanel').hidden,true);
    assert.equal(h.element('miniTutorLauncher').getAttribute('aria-expanded'),'false');
    assert.equal(h.context.document.activeElement,h.element('miniTutorLauncher'));
    h.run('toggleMiniTutor(true);toggleMiniTutor(false)');
    assert.equal(h.context.document.activeElement,h.element('miniTutorLauncher'));
});

test('trade history filters by symbol, side and inclusive date range, and clears',()=>{
    const h=harness(new Map(),{boot:true});
    h.run('account.history=[{symbol:"AAPL",side:"BUY",shares:1,price:250,total:250,timestamp:"2026-04-03T18:00:00.000Z"},{symbol:"AAPL",side:"SELL",shares:1,price:255,total:255,timestamp:"2026-04-03T19:00:00.000Z"},{symbol:"NVDA",side:"BUY",shares:1,price:140,total:140,timestamp:"2026-04-02T18:00:00.000Z"}];renderTradeHistory()');
    h.element('historyFilter').value='aapl';h.element('historySideFilter').value='BUY';h.element('historyFromFilter').value='2026-04-03';h.element('historyToFilter').value='2026-04-03';h.run('renderTradeHistory()');
    assert.equal(h.run('getFilteredTradeHistory().length'),1);assert.match(h.element('tradeHistorySummary').textContent,/Showing 1 of 3/);assert.match(h.element('tradeHistory').innerHTML,/AAPL/);assert.doesNotMatch(h.element('tradeHistory').innerHTML,/NVDA|SELL/);
    h.run('clearTradeHistoryFilters()');assert.equal(h.run('getFilteredTradeHistory().length'),3);assert.equal(h.element('historySideFilter').value,'all');
});

test('CSV export contains only filtered trades and neutralizes spreadsheet formulas',()=>{
    const h=harness(new Map(),{boot:true});let csv='';
    h.context.Blob=class {constructor(parts){csv=parts.join('');}};
    h.context.URL={createObjectURL:()=>"blob:test",revokeObjectURL(){}};
    h.element('historyFilter').value='AAPL';h.run('account.history=[{symbol:"AAPL",side:"BUY",shares:1,price:250,total:250,timestamp:"2026-04-03T18:00:00.000Z"},{symbol:"NVDA",side:"SELL",shares:1,price:180,total:180,timestamp:"2026-04-02T18:00:00.000Z"}];renderTradeHistory();exportTradeHistoryCsv()');
    assert.match(csv,/AAPL/);assert.doesNotMatch(csv,/NVDA/);assert.match(h.element('historyExportStatus').textContent,/Exported 1 matching trades/);
    assert.equal(h.run('csvCell("=SUM(A1:A2)")'),"\"'=SUM(A1:A2)\"");
});

test('long history falls back to bounded pages while CSV exports every matching trade',()=>{
    const h=harness(new Map(),{boot:true});
    let csv='';
    h.context.Blob=class {constructor(parts){csv=parts.join('');}};
    h.context.URL={createObjectURL:()=>"blob:test",revokeObjectURL(){}};
    h.element('historyFilter').value='AAPL';
    h.run(`account.history=Array.from({length:170},(_,index)=>({symbol:index%2?"NVDA":"AAPL",side:"BUY",shares:index+1,price:10}));renderTradeHistory();`);
    const rows=()=>h.element('tradeHistory').innerHTML;
    assert.match(rows(),/aria-posinset="1" aria-setsize="85"/);
    assert.equal((rows().match(/role="listitem"/g)||[]).length,40);
    h.run('stepTradeHistory(1);stepTradeHistory(1);exportTradeHistoryCsv()');
    assert.equal(h.element('historyPageNumber').textContent,'Page 3 of 3');
    assert.equal(h.element('historyNextPage').disabled,true);
    assert.match(rows(),/aria-posinset="85" aria-setsize="85"/);
    assert.equal((rows().match(/role="listitem"/g)||[]).length,5);
    assert.equal(csv.split('\r\n').length,86);
    assert.doesNotMatch(csv,/NVDA/);

    h.element('historyFilter').value='NVDA';
    h.run('renderTradeHistory()');
    assert.equal(h.element('historyPageNumber').textContent,'Page 1 of 3');
    assert.doesNotMatch(rows(),/AAPL/);
});

test('changing profiles during virtual-module load mounts only the current history',async()=>{
    const h=harness(new Map(),{boot:true});
    h.context.ResizeObserver=class {};
    h.element('portfolio-page').classList.add('active');
    const mounted=[];
    let disposed=0,resolveModule;
    h.context.testModule=new Promise(resolve=>{resolveModule=resolve;});
    h.run(`tradeHistoryModule=testModule;
        account.history=Array.from({length:70},()=>({symbol:"AAPL",side:"BUY",shares:1,price:10}));renderTradeHistory();
        profile={email:"other@example.com"};
        account.history=Array.from({length:70},()=>({symbol:"NVDA",side:"BUY",shares:1,price:10}));renderTradeHistory();`);
    resolveModule({mountTradeHistory:(_,trades)=>{mounted.push(trades[0].symbol);return ()=>{disposed++;};}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(mounted,['NVDA']);
    assert.equal(h.element('historyPagination').hidden,true);
    h.run('changeTradeHistoryView("pages")');
    assert.equal(disposed,1);
    assert.equal(h.element('historyPagination').hidden,false);
    assert.doesNotMatch(h.element('tradeHistory').innerHTML,/AAPL/);
});

test('failure loading the virtualizer leaves history and page navigation available',async()=>{
    const h=harness(new Map(),{boot:true});
    h.context.ResizeObserver=class {};
    h.element('portfolio-page').classList.add('active');
    h.run(`tradeHistoryModule=Promise.reject(new Error("Asset unavailable"));
        account.history=Array.from({length:70},()=>({symbol:"AAPL",side:"BUY",shares:1,price:10}));renderTradeHistory();`);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.element('historyPagination').hidden,false);
    assert.equal(h.element('historyViewMode').value,'pages');
    assert.equal(h.element('historyScrollOption').disabled,true);
    assert.match(h.element('historyViewStatus').textContent,/Browse by page/);
    h.run('stepTradeHistory(1)');
    assert.match(h.element('tradeHistory').innerHTML,/aria-posinset="70" aria-setsize="70"/);
});

test('stock details set up a paper order without placing it',()=>{
    const h=harness(new Map(),{boot:true});h.run('openStock("AAPL");prepareStockOrder("AAPL","BUY")');
    assert.equal(h.element('orderSymbol').value,'AAPL');assert.equal(h.element('orderSide').value,'BUY');assert.equal(h.element('orderShares').value,'1');assert.equal(h.element('portfolio-page').classList.contains('active'),true);assert.match(h.element('orderStatus').textContent,/Review the order/);assert.equal(h.run('account.history.length'),0);
    h.run('account=PaperEngine.execute(account,"AAPL","BUY",0.25,stocks.AAPL.price);renderStockDetail();prepareStockOrder("AAPL","SELL")');
    assert.equal(h.element('orderSide').value,'SELL');assert.equal(h.element('orderShares').value,'0.25');assert.equal(h.run('account.history.length'),1);
});

test('portfolio info popovers open on click, not hover or focus',()=>{
    const h=harness(new Map(),{boot:true});let expanded='false';
    const trigger={getAttribute:()=>expanded,setAttribute:(name,value)=>{if(name==='aria-expanded')expanded=value;}};
    h.context.document.querySelectorAll=selector=>selector===".help-trigger[aria-expanded='true']"&&expanded==='true'?[trigger]:[];
    const click=h.events.get('click').at(-1);click({target:{closest:()=>trigger}});assert.equal(expanded,'true');
    click({target:{closest:()=>null}});assert.equal(expanded,'false');
    const css=fs.readFileSync('public/styles.css','utf8');assert.match(css,/\.help-trigger\[aria-expanded="true"\] \.help-content\s*\{\s*display:block\s*!important;/);assert.doesNotMatch(css,/\.help-trigger:(?:hover|focus-visible) \.help-content/);
    h.context.document.querySelectorAll=selector=>selector==='.help-trigger'?[trigger]:[];expanded='true';h.windowEvents.get('pageshow').at(-1)();assert.equal(expanded,'false');
});

test('mobile navigation and home dashboard expose compact, accessible destinations',()=>{
    const html=fs.readFileSync('public/index.html','utf8');
    const css=fs.readFileSync('public/styles.css','utf8');
    const app=fs.readFileSync('public/app.js','utf8');
    const bar=html.match(/<nav class="bottom-nav"[\s\S]*?<\/nav>/)?.[0]||'';
    assert.equal((bar.match(/<button\b/g)||[]).length,5);
    for(const page of ['home','markets','portfolio','learn'])assert.match(bar,new RegExp(`data-page="${page}"`));
    assert.match(bar,/id="mobileMoreButton"/);
    for(const page of ['trending','news','ai','community','other','copyright'])assert.match(html,new RegExp(`data-page="${page}"`));
    for(const id of ['homeAccountValue','homeBuyingPower','homeInvestedValue','homeOpenPositions'])assert.match(html,new RegExp(`id="${id}"`));
    assert.match(css,/grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(css,/env\(safe-area-inset-bottom\)/);
    assert.match(css,/body\.keyboard-open \.bottom-nav\s*\{\s*display:\s*none;/);
    assert.doesNotMatch(css,/overflow-x:\s*hidden/);
    assert.match(app,/function toggleMobileMore\(force\)/);
    assert.match(app,/homeInvestedValue/);
});


test('Escape from the focused tutor takes priority over an open mobile More menu',()=>{
    const h=harness(new Map(),{boot:true});
    h.run('toggleMiniTutor(true);toggleMobileMore(true)');
    h.element('miniTutorInput').closest=()=>h.element('miniTutorPanel');
    h.element('miniTutorInput').focus();
    for(const handler of h.events.get('keydown'))handler({key:'Escape',target:h.element('miniTutorInput'),preventDefault(){}});
    assert.equal(h.element('miniTutorPanel').hidden,true);
    assert.equal(h.element('mobileMoreMenu').hidden,false);
    assert.equal(h.context.document.activeElement,h.element('miniTutorLauncher'));
});

test('lesson answers belong to a named question group and saved feedback is announced', async () => {
    const h = harness(new Map(), { boot: true });
    const lesson = h.run('lessons[0]');
    h.run('openLesson(lessons[0].id)');
    const quiz = h.element('quizArea').innerHTML;
    assert.match(quiz, /<fieldset class="quiz-question">\s*<legend>\s*1\./);
    assert.match(quiz, /What does owning a share generally represent\?/);
    assert.match(quiz, /<\/legend>\s*<div class="quiz-choices">/);
    assert.match(quiz, /<div id="quizResult" role="status" aria-atomic="true"><\/div>/);
    h.context.document.querySelector = () => ({ value: String(lesson.quiz[0].answer) });
    await h.run('submitQuiz()');
    assert.match(h.element('quizResult').innerHTML, /Lesson complete!/);
    assert.equal(h.run('lessonProgress[lessons[0].id].percent'), 100);
    assert.equal(h.run('account.history.length'), 0);
});


test("next lesson stays in path order, skips completed lessons and wraps only when needed",()=>{
    const h = harness();
    assert.equal(h.run('nextLesson("stocks101").id'),"marketcap");
    h.run('lessonProgress.marketcap={completed:true}');
    assert.equal(h.run('nextLesson("stocks101").id'),"dividends");
    assert.equal(h.run('nextLesson("responsible-ai").id'),"stocks101");
    h.run('lessonProgress=Object.fromEntries(lessons.map(l=>[l.id,{completed:true}]))');
    assert.equal(h.run('nextLesson("stocks101")'),undefined);
    assert.equal(h.run('nextLesson()'),undefined);
});
