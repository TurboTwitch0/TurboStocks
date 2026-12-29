"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const clock = require("../public/market-clock");
const {createApp} = require("../backend");
const {createQuoteLoader} = require("../market-data");
const now = Date.parse("2026-12-29T17:00:37Z");
const iso = ms=>new Date(ms).toISOString();
const credentials = {
    NODE_ENV:"production", MARKET_FEED_PROVIDER:"alpaca", ALPACA_DATA_KEY_ID:"demo-key-id",
    ALPACA_DATA_SECRET_KEY:"demo-key-value", ALPACA_SIP_DELAY_MINUTES:"0"
};

function sample(at = now) {
    const period = clock.session(at);
    const open = clock.easternTime(period.expectedDate,570);
    const previous = clock.session(open-1).expectedDate;
    const startOfDay = day=>iso(clock.easternTime(day,0));
    const daily = [{t:startOfDay(previous),c:100},{t:startOfDay(period.expectedDate),c:101,h:130,l:98,v:7000}];
    const minutes = Array.from({length:Math.min(390,Math.floor((Math.min(at,period.lastCloseAt)-open)/60000))},
        (_,i)=>({t:iso(open+i*60000),c:100+i*.03+Math.sin(i/6)*.2}));
    return {daily,minutes};
}
function fixture(data, records) {
    return async (url,options)=>{
        records.push({url,options});
        const {searchParams:q} = url;
        const daily = q.get("timeframe") === "1Day";
        const bars = {};
        for (const [symbol,series] of Object.entries(data)) {
            bars[symbol] = daily ? series.daily : series.minutes.filter(bar=>
                Date.parse(bar.t) >= Date.parse(q.get("start")) && Date.parse(bar.t) <= Date.parse(q.get("end")));
        }
        return JSON.stringify({bars,next_page_token:null});
    };
}

test("the SIP adapter uses two fixed-host requests, UTC boundaries, and only regular completed minutes",async t=>{
    t.mock.method(Date,"now",()=>now);
    const calls = [];
    const rows = sample();
    const records = {AAPL:rows,NOT_TRACKED:rows,MSFT:{daily:rows.daily.slice(1),minutes:rows.minutes}};
    const provider = createQuoteLoader(fixture(records,calls),credentials);
    assert.equal(provider.loadIndices,null);
    const response = await provider.load();
    assert.equal(calls.length,2);
    assert.equal(calls[0].options.signal,calls[1].options.signal);
    for (const {url,options} of calls) {
        assert.equal(url.origin+url.pathname,"https://data.alpaca.markets/v2/stocks/bars");
        assert.equal(url.searchParams.get("symbols").split(",").length,12);
        assert.equal(url.searchParams.get("feed"),"sip");
        assert.equal(url.searchParams.get("adjustment"),"split");
        assert.equal(options.headers["APCA-API-KEY-ID"],credentials.ALPACA_DATA_KEY_ID);
        assert.equal(options.headers["APCA-API-SECRET-KEY"],credentials.ALPACA_DATA_SECRET_KEY);
        assert.doesNotMatch(url.href,/demo-key/);
    }
    assert.equal(calls[1].url.searchParams.get("end"),"2026-12-29T16:59:00.000Z");
    assert.equal(response.quotes.length,1);
    const quote = response.quotes[0];
    assert.equal(quote.priceBasis,"minute-close");
    assert.equal(quote.price,rows.minutes.at(-1).c);
    assert.equal(quote.previousPrice,100);
    assert.equal(quote.marketTime,"2026-12-29T17:00:00.000Z");
    assert.equal(quote.estimate30m.sampleBars,31);
    assert.equal(quote.estimate30m.review.length,3);
    assert.equal(quote.volume,undefined);
    assert.equal(quote.dayLow,undefined);
    assert.doesNotMatch(JSON.stringify(response),/demo-key|APCA-API|data\.alpaca\.markets/);
});

test("delayed consolidated data stops at the entitled cutoff and never generates a scenario",async t=>{
    t.mock.method(Date,"now",()=>now);
    const calls = [];
    const provider = createQuoteLoader(fixture({MSFT:sample()},calls),{...credentials,ALPACA_SIP_DELAY_MINUTES:"15"});
    const {quotes:[q]} = await provider.load();
    assert.equal(q.marketTime,"2026-12-29T16:45:00.000Z");
    assert.equal(q.delayMinutes,15);
    assert.equal(q.scenarioReason,"delayed");
    assert.equal(q.estimate30m,null);
    assert.equal(q.observed30m.changes.length,31);
    assert.equal(calls[0].url.searchParams.get("end"),"2026-12-29T04:59:00.000Z");
    assert.equal(calls[1].url.searchParams.get("end"),"2026-12-29T16:44:00.000Z");
});

test("opening, spring DST and holiday early-close boundaries use the right prior trading day",async t=>{
    let at = Date.parse("2026-03-09T13:30:30Z");
    t.mock.method(Date,"now",()=>at);
    const calls = [];
    const first = await createQuoteLoader(fixture({},calls),credentials).load();
    assert.equal(first.firstIntervalAt,"2026-03-09T13:31:00.000Z");
    assert.deepEqual(first.quotes,[]);
    assert.equal(calls.length,0);
    at = Date.parse("2026-03-09T14:45:00Z");
    const march = await createQuoteLoader(fixture({AMD:sample(at)},calls),credentials).load();
    assert.equal(calls[0].url.searchParams.get("start"),"2026-03-06T05:00:00.000Z");
    assert.equal(march.quotes[0].previousPrice,100);
    at = Date.parse("2026-12-28T12:00:00Z");
    const winter = await createQuoteLoader(fixture({AMD:sample(at)},calls),credentials).load();
    assert.equal(calls[2].url.searchParams.get("start"),"2026-12-23T05:00:00.000Z");
    assert.equal(winter.quotes[0].marketTime,"2026-12-24T18:00:00.000Z");
    assert.equal(winter.quotes[0].scenarioReason,"closed");
    assert.equal(winter.quotes[0].estimate30m,null);
});

test("incomplete, ambiguous, or unknown settings fail before any data leaves the server",async()=>{
    const calls = [];
    for (const config of [
        {MARKET_FEED_PROVIDER:"alpaca"},
        {ALPACA_DATA_KEY_ID:"demo-only"}, {...credentials,ALPACA_SIP_DELAY_MINUTES:undefined},
        {...credentials,ALPACA_DATA_SECRET_KEY:"invalid\nheader"},
        {...credentials,MARKET_FEED_URL:"https://example.test/private"},
        {...credentials,MARKET_FEED_PROVIDER:"unknown",ALLOW_YAHOO_FINANCE:"true"},
        {...credentials,ALPACA_SIP_DELAY_MINUTES:"5"}
    ]) {
        const provider = createQuoteLoader(fixture({},calls),config);
        assert.equal(provider.loadIndices,null);
        await assert.rejects(provider.load());
    }
    assert.equal(calls.length,0);
});

test("partial or out-of-order minute pages cannot become a last price or a replay",async t=>{
    t.mock.method(Date,"now",()=>now);
    const data = sample();
    data.minutes.reverse();
    await assert.rejects(createQuoteLoader(fixture({AAPL:data},[]),credentials).load());
    const incomplete = async()=>JSON.stringify({bars:{}, next_page_token:"private-page"});
    await assert.rejects(createQuoteLoader(incomplete,credentials).load(),/Incomplete bars/);
    const bad = sample();
    bad.daily[0].t = "2026-12-24T05:00:00Z";
    await assert.rejects(createQuoteLoader(fixture({JPM:bad},[]),credentials).load());
});

test("the HTTP service coalesces a throttle and discloses neither upstream body nor auth material",async t=>{
    t.mock.method(Date,"now",()=>now);
    let calls=0;
    const listener = createApp({env:credentials,fetchImpl:async(url,options)=>{
        calls++;
        assert.equal(options.redirect,"error");
        return new Response("sensitive vendor error",{status:429,headers:{"Retry-After":"120"}});
    }}).listen(0,"127.0.0.1");
    await new Promise(resolve=>listener.once("listening",resolve));
    t.after(()=>new Promise(resolve=>listener.close(resolve)));
    const url = "http://127.0.0.1:"+listener.address().port+"/api/trending-stocks";
    for (const result of await Promise.all([fetch(url),fetch(url)])) {
        assert.equal(result.status,502);
        assert.equal(result.headers.get("Retry-After"),"120");
        assert.doesNotMatch(await result.text(),/demo-key|sensitive|alpaca/);
    }
    assert.equal(calls,1);
});
