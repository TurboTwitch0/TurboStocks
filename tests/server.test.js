const {test}=require('node:test');const assert=require('node:assert/strict');const {createApp}=require('../backend');
// Market-sensitive fixtures must run inside a real regular session even on weekends.
const openTime = Date.parse('2026-12-22T16:30:00Z');
async function serve(t,options={}) {
    const app=createApp({env:{}, ...options});const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}
const rss='<rss version="2.0"><channel><title>Study news</title><link>https://publisher.test</link><description>Feed</description><item><title>Source headline</title><link>https://publisher.test/story</link><pubDate>Mon, 12 Oct 2026 12:00:00 GMT</pubDate><description>Educational summary</description></item></channel></rss>';
test('serve all assets, redirects and headers without exposing project internals',async t=>{
    const base=await serve(t,{liveData:false});
    for(const path of ['/','/styles.css','/app.js','/paper-engine.js','/ui.js','/study-journal.js','/sw.js','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png']){
        const response=await fetch(base+path);assert.equal(response.status,200,path);assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.equal(response.headers.get('x-frame-options'),'SAMEORIGIN');
    }
    for(const path of ['/css','/style.css','/java'])assert.equal((await fetch(base+path,{redirect:'manual'})).status,308);
    for(const path of ['/backend.js','/package.json','/node_modules/express/index.js','/tests/frontend.test.js'])assert.equal((await fetch(base+path)).status,404,path);
});
test('missing and repeated query values, unknown endpoints and disabled feeds',async t=>{
    const base=await serve(t,{liveData:false});
    for(const path of ['/api/search','/api/search?q=','/api/search?q=a&q=b'])assert.equal((await fetch(base+path)).status,400);
    assert.equal((await fetch(base+'/api/search?q=test')).status,503);assert.equal((await fetch(base+'/api/trending-stocks')).status,503);
    assert.equal((await fetch(base+'/api/movers/kalshi')).status,404);assert.equal((await fetch(base+'/api/missing')).status,404);
});
test('news cache and concurrent searches coalesce upstream requests',async t=>{
    let calls=0;const base=await serve(t,{fetchImpl:async()=>{calls++;await new Promise(resolve=>setTimeout(resolve,10));return new Response(rss);}});
    const results=await Promise.all(Array.from({length:4},()=>fetch(base+'/api/search?q=education').then(r=>r.json())));
    assert.equal(calls,1);assert.equal(results[0].articles[0].title,'Source headline');assert.ok(results[0].articles[0].publishedAt);
    const response=await fetch(base+'/api/search?q=EDUCATION');assert.equal(response.headers.get('cache-control'),'no-store');assert.equal((await response.json()).cached,true);assert.equal(calls,1);
});
test('news provider HTTP errors, timeouts, malformed XML and oversized bodies return 502',async t=>{
    const variants=[async()=>new Response('',{status:503}),async()=>{throw new Error('Timeout');},async()=>new Response('not XML'),async()=>new Response('x'.repeat(1024*1024+1))];
    for(const fetchImpl of variants){const base=await serve(t,{fetchImpl});const response=await fetch(base+'/api/search?q=provider-failure');assert.equal(response.status,502);assert.equal((await response.json()).error,'Could not retrieve news. Try again later.');}
});
test('unsafe article links are removed',async t=>{
    const base=await serve(t,{fetchImpl:async()=>new Response(rss.replace('https://publisher.test/story','javascript:alert(1)'))});
    const data=await (await fetch(base+'/api/search?q=links')).json();assert.equal(data.articles[0].link,'');
});
test('quotes coalesce concurrent loads and preserve provider time/source',async t=>{
    t.mock.method(Date, "now", () => openTime);
    let calls=0;const now=Math.floor(Date.now()/1000),timestamps=Array.from({length:31},(_,index)=>now-(30-index)*60),closes=Array.from({length:31},(_,index)=>119.7+index*.01);
    const base=await serve(t,{fetchImpl:async()=>{calls++;await new Promise(resolve=>setTimeout(resolve,10));return Response.json({chart:{result:[{meta:{regularMarketPrice:120,chartPreviousClose:100,regularMarketTime:now,currency:'USD'},timestamp:timestamps,indicators:{quote:[{close:closes}]}}]}});}});
    const data=await Promise.all(Array.from({length:4},()=>fetch(base+'/api/trending-stocks').then(r=>r.json())));
    assert.equal(calls,12);assert.equal(data[0].quotes.length,12);assert.equal(data[0].quotes[0].change,20);assert.equal(data[0].quotes[0].previousPrice,100);assert.equal(data[0].quotes[0].priceChange,20);assert.ok(data[0].quotes[0].marketTime);assert.equal(data[0].quotes[0].estimate30m.horizonMinutes,30);assert.ok(data[0].quotes[0].estimate30m.move>0);assert.ok(data[0].quotes[0].estimate30m.movePercent>0);assert.equal(data[0].quotes[0].estimate30m.directionalAgreement,3);assert.ok(data[0].quotes[0].estimate30m.low<data[0].quotes[0].estimate30m.move);assert.ok(data[0].quotes[0].estimate30m.high>data[0].quotes[0].estimate30m.move);assert.ok(data[0].quotes[0].estimate30m.lowPercent<data[0].quotes[0].estimate30m.movePercent);assert.ok(data[0].quotes[0].estimate30m.highPercent>data[0].quotes[0].estimate30m.movePercent);assert.match(data[0].source,/unofficial/);
    const cached=await(await fetch(base+'/api/trending-stocks')).json();assert.equal(cached.cached,true);assert.equal(calls,12);
});
test('cached quotes suppress scenarios when their bars cross the freshness limit without reloading providers', async t => {
    let clock = openTime, calls = 0;
    t.mock.method(Date, 'now', () => clock);
    const now = Math.floor(clock / 1000), lastBar = now - 290;
    const timestamp = Array.from({length: 31}, (_, index) => lastBar - (30 - index) * 60);
    const close = timestamp.map((_, index) => 100 + index * .01);
    const base = await serve(t, {fetchImpl: async () => {
        calls++;
        return Response.json({chart: {result: [{
            meta: {regularMarketPrice: 100.3, chartPreviousClose: 100, regularMarketTime: now - 270, currency: 'USD'},
            timestamp, indicators: {quote: [{close}]},
        }]}});
    }});
    const first = await (await fetch(base + '/api/trending-stocks')).json();
    assert.ok(first.quotes.every(quote => quote.estimate30m !== null));
    assert.equal(Object.hasOwn(first.quotes[0].estimate30m, 'expiresAt'), false, 'expiry stays internal');
    clock += 5000;
    const freshCached = await (await fetch(base + '/api/trending-stocks')).json();
    assert.equal(freshCached.cached, true);
    assert.ok(freshCached.quotes.every(quote => quote.estimate30m !== null));
    clock += 15000;
    const expiredCached = await (await fetch(base + '/api/trending-stocks')).json();
    assert.equal(expiredCached.cached, true);
    assert.ok(expiredCached.quotes.every(quote => quote.estimate30m === null));
    assert.equal(expiredCached.quotes[0].price, first.quotes[0].price, 'the cached provider quote remains available');
    assert.equal(expiredCached.quotes[0].marketTime, first.quotes[0].marketTime);
    assert.equal(Object.hasOwn(expiredCached, 'scenarioExpiresAt'), false, 'cache metadata stays internal');
    assert.equal(calls, 12, 'scenario expiry does not trigger additional upstream requests');
});
test('coalesced quote responses suppress scenarios that expire while another provider request is pending', async t => {
    let clock = openTime, calls = 0, releaseLast, markHeld;
    t.mock.method(Date, 'now', () => clock);
    const held = new Promise(resolve => { markHeld = resolve; });
    const lastRequest = new Promise(resolve => { releaseLast = resolve; });
    const quoteTime = Math.floor(clock / 1000) - 290;
    const timestamp = Array.from({length: 31}, (_, index) => quoteTime - (30 - index) * 60);
    const close = timestamp.map((_, index) => 100 + index * .01);
    const base = await serve(t, {fetchImpl: async url => {
        calls++;
        if (url.pathname.endsWith('/JPM')) { markHeld(); await lastRequest; }
        return Response.json({chart: {result: [{
            meta: {regularMarketPrice: 100.3, chartPreviousClose: 100, regularMarketTime: quoteTime, currency: 'USD'},
            timestamp, indicators: {quote: [{close}]},
        }]}});
    }});
    const requests = [fetch(base + '/api/trending-stocks'), fetch(base + '/api/trending-stocks')];
    await held;
    // Let already-resolved bodies finish before the held provider advances the clock.
    await new Promise(resolve => setImmediate(resolve));
    clock += 20000;
    releaseLast();
    const responses = await Promise.all(requests);
    for (const response of responses) {
        assert.equal(response.status, 200);
        const data = await response.json();
        assert.equal(data.quotes.length, 12);
        assert.ok(data.quotes.every(quote => quote.estimate30m === null));
        assert.equal(Object.hasOwn(data, 'scenarioExpiresAt'), false);
    }
    assert.equal(calls, 12, 'concurrent clients continue sharing the same provider load');
});
test('quotes reject zero/negative/malformed prices and unavailable providers',async t=>{
    for(const price of [0,-1,null]){
        const base=await serve(t,{fetchImpl:async()=>Response.json({chart:{result:[{meta:{regularMarketPrice:price,chartPreviousClose:100}}]}})});
        assert.equal((await fetch(base+'/api/trending-stocks')).status,502);
    }
    const base=await serve(t,{fetchImpl:async()=>{throw new Error('Timeout');}});assert.equal((await fetch(base+'/api/trending-stocks')).status,502);
});
test('provider quote numbers reject coercible JSON values and retain valid numeric strings', async t => {
    for (const field of ['regularMarketPrice', 'chartPreviousClose']) {
        for (const invalid of [true, false, [120], [], {}, '', '   ', null]) {
            const meta = {regularMarketPrice: 120, chartPreviousClose: 100, [field]: invalid};
            const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{meta}]}})});
            const response = await fetch(base + '/api/trending-stocks');
            assert.equal(response.status, 502, `${field}: ${JSON.stringify(invalid)}`);
        }
    }
    const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{meta: {
        regularMarketPrice: '120', chartPreviousClose: '100', regularMarketTime: '1800000000', currency: 'USD',
    }}]}})});
    const response = await fetch(base + '/api/trending-stocks');
    assert.equal(response.status, 200);
    const quote = (await response.json()).quotes[0];
    assert.equal(quote.price, 120);
    assert.equal(quote.previousPrice, 100);
    assert.equal(quote.change, 20);
    assert.equal(quote.marketTime, new Date(1800000000 * 1000).toISOString());
});
test('missing or malformed provider quote timestamps stay unknown rather than becoming epoch dates', async t => {
    for (const regularMarketTime of [null, true, false, [], [1800000000], {}, '', '   ', 0, -1]) {
        const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{meta: {
            regularMarketPrice: 120, chartPreviousClose: 100, regularMarketTime,
        }}]}})});
        const data = await (await fetch(base + '/api/trending-stocks')).json();
        assert.equal(data.quotes[0].marketTime, '', JSON.stringify(regularMarketTime));
        assert.equal(data.quotes[0].estimate30m, null);
    }
});
test('recent quotes and intraday bars must describe the same market window for a scenario', async t => {
    t.mock.method(Date, "now", () => openTime);
    const now = Math.floor(Date.now() / 1000);
    for (const offsetSeconds of [-240, 240, -60]) {
        const timestamp = Array.from({length: 31}, (_, index) => now + offsetSeconds - (30 - index) * 60);
        const close = timestamp.map((_, index) => 100 + index * .1);
        const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{
            meta: {regularMarketPrice: 103, chartPreviousClose: 100, regularMarketTime: now, currency: 'USD'},
            timestamp, indicators: {quote: [{close}]},
        }]}})});
        const data = await (await fetch(base + '/api/trending-stocks')).json();
        assert.equal(data.quotes[0].price, 103, 'a valid provider quote stays usable');
        assert.equal(data.quotes[0].estimate30m !== null, offsetSeconds === -60, `bar offset ${offsetSeconds}s`);
    }
});
test('intraday scenarios reject coerced close prices and array timestamps', async t => {
    t.mock.method(Date, "now", () => openTime);
    const now = Math.floor(Date.now() / 1000);
    for (const variant of ['boolean closes', 'array closes', 'array timestamps']) {
        let timestamp = Array.from({length: 31}, (_, index) => now - (30 - index) * 60);
        let close = timestamp.map((_, index) => 100 + index * .1);
        if (variant === 'boolean closes') close = close.map(() => true);
        if (variant === 'array closes') close = close.map(value => [value]);
        if (variant === 'array timestamps') timestamp = timestamp.map(value => [value]);
        const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{
            meta: {regularMarketPrice: 103, chartPreviousClose: 100, regularMarketTime: now},
            timestamp, indicators: {quote: [{close}]},
        }]}})});
        const data = await (await fetch(base + '/api/trending-stocks')).json();
        assert.equal(data.quotes[0].price, 103);
        assert.equal(data.quotes[0].estimate30m, null, variant);
    }
});
test('stale quotes do not produce a fresh 30-minute trend scenario',async t=>{
    t.mock.method(Date, "now", () => openTime);
    const staleTime=Math.floor(Date.now()/1000)-3600,timestamps=Array.from({length:31},(_,index)=>staleTime-(30-index)*60),closes=Array.from({length:31},(_,index)=>100+index*.1);
    const base=await serve(t,{fetchImpl:async()=>Response.json({chart:{result:[{meta:{regularMarketPrice:103,chartPreviousClose:100,regularMarketTime:staleTime,currency:'USD'},timestamp:timestamps,indicators:{quote:[{close:closes}]}}]}})});
    const data=await(await fetch(base+'/api/trending-stocks')).json();assert.equal(data.quotes[0].estimate30m,null);assert.equal(data.quotes[0].priceChange,3);
});
test('fresh quote metadata does not make stale intraday bars current', async t => {
    t.mock.method(Date, "now", () => openTime);
    const now = Math.floor(Date.now() / 1000);
    const timestamp = Array.from({length: 31}, (_, index) => now - 3600 - (30 - index) * 60);
    const close = timestamp.map((_, index) => 100 + index * .1);
    const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{
        meta: {regularMarketPrice: 103, chartPreviousClose: 100, regularMarketTime: now, currency: 'USD'},
        timestamp, indicators: {quote: [{close}]},
    }]}})});
    const data = await (await fetch(base + '/api/trending-stocks')).json();
    assert.equal(data.quotes[0].price, 103, 'the provider quote is still usable');
    assert.equal(data.quotes[0].estimate30m, null, 'old bars cannot support a current 30-minute scenario');
});
test('intraday scenarios reject duplicate or out-of-order bars', async t => {
    t.mock.method(Date, "now", () => openTime);
    const now = Math.floor(Date.now() / 1000);
    for (const duplicate of [false, true]) {
        const timestamp = Array.from({length: 31}, (_, index) => now - (30 - index) * 60);
        if (duplicate) timestamp[12] = timestamp[11];
        else [timestamp[11], timestamp[12]] = [timestamp[12], timestamp[11]];
        const close = timestamp.map((_, index) => 100 + index * .1);
        const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{
            meta: {regularMarketPrice: 103, chartPreviousClose: 100, regularMarketTime: now, currency: 'USD'},
            timestamp, indicators: {quote: [{close}]},
        }]}})});
        const data = await (await fetch(base + '/api/trending-stocks')).json();
        assert.equal(data.quotes[0].estimate30m, null);
    }
});
test('scenario timestamps normalize numeric strings but reject missing, invalid, or future history', async t => {
    t.mock.method(Date, "now", () => openTime);
    const now = Math.floor(Date.now() / 1000);
    for (const variant of ['numeric strings', 'missing latest', 'invalid timestamps', 'future timestamps']) {
        let timestamp = Array.from({length: 31}, (_, index) => now - (30 - index) * 60);
        const close = timestamp.map((_, index) => 100 + index * .1);
        if (variant === 'numeric strings') timestamp = timestamp.map((time, index) => index % 2 ? String(time) : time);
        if (variant === 'missing latest') timestamp[30] = null;
        if (variant === 'invalid timestamps') timestamp.fill('invalid');
        if (variant === 'future timestamps') timestamp = timestamp.map(time => time + 600);
        const base = await serve(t, {fetchImpl: async () => Response.json({chart: {result: [{
            meta: {regularMarketPrice: 103, chartPreviousClose: 100, regularMarketTime: now, currency: 'USD'},
            timestamp, indicators: {quote: [{close}]},
        }]}})});
        const data = await (await fetch(base + '/api/trending-stocks')).json();
        assert.equal(data.quotes[0].price, 103, variant);
        assert.equal(data.quotes[0].estimate30m !== null, variant === 'numeric strings', variant);
    }
});
test('30-minute trend scenario follows a decline and exposes the estimated percent move',async t=>{
    t.mock.method(Date, "now", () => openTime);
    const now=Math.floor(Date.now()/1000),timestamps=Array.from({length:31},(_,index)=>now-(30-index)*60),closes=Array.from({length:31},(_,index)=>120-index*.01);
    const base=await serve(t,{fetchImpl:async()=>Response.json({chart:{result:[{meta:{regularMarketPrice:119.7,chartPreviousClose:120,regularMarketTime:now,currency:'USD'},timestamp:timestamps,indicators:{quote:[{close:closes}]}}]}})});
    const data=await(await fetch(base+'/api/trending-stocks')).json(),estimate=data.quotes[0].estimate30m;
    assert.ok(estimate.move<0);assert.ok(estimate.movePercent<0);assert.ok(estimate.low<estimate.move);assert.ok(estimate.high>estimate.move);assert.equal(estimate.directionalAgreement,3);
});
test('API rate limit supplies Retry-After while health stays available',async t=>{
    const base=await serve(t,{liveData:false});for(let i=0;i<40;i++)assert.equal((await fetch(base+'/api/missing')).status,404);
    const response=await fetch(base+'/api/missing');assert.equal(response.status,429);assert.equal(response.headers.get('retry-after'),'60');assert.equal((await fetch(base+'/health')).status,200);
});

