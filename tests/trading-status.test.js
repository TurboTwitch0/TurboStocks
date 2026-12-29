"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createHaltCheck} = require("../providers/trading-status");
const {createQuoteLoader,quoteResponse,SYMBOLS} = require("../market-data");
const {snapshot} = require("../public/market-context");

const noon = Date.parse("2026-12-29T17:00:32Z");
const stamp = ms=>new Date(ms).toISOString();
const config = {MARKET_FEED_NAME:"Demo feed",MARKET_FEED_URL:"https://feed.example.test/data",
    MARKET_FEED_PUBLIC_URL:"https://example.test/quotes"};
function record(symbol) {
    const bars = Array.from({length:31},(_,i)=>({time:stamp(noon-(30-i)*60000),close:100+i*.1}));
    return {symbol,currency:"USD",price:103,previousPrice:101,marketTime:stamp(noon),delayMinutes:0,interval:"1m",bars};
}
const batch = {quotes:["AAPL","AMD","JPM"].map(record)};
const publish = time=>new Date(time).toUTCString();
function item(symbol,trade) {
    return '<item><title>'+symbol+'</title><ndaq:IssueSymbol>'+symbol+'</ndaq:IssueSymbol>'+
        '<ndaq:HaltDate>12/29/2026</ndaq:HaltDate><ndaq:HaltTime>11:09:34.846</ndaq:HaltTime>'+
        '<ndaq:ResumptionDate>12/29/2026</ndaq:ResumptionDate><ndaq:ResumptionQuoteTime>11:20:00</ndaq:ResumptionQuoteTime>'+
        '<ndaq:ResumptionTradeTime>'+trade+'</ndaq:ResumptionTradeTime></item>';
}
function rss(at = noon) {
    return '<rss version="2.0" xmlns:ndaq="http://www.nasdaqtrader.com/"><channel>'+
        '<title>NASDAQTrader.com</title><pubDate>'+publish(at)+'</pubDate><ndaq:numItems>4</ndaq:numItems>'+
        item("AAPL","")+item("AMD","11:59:59")+item("JPM","11:25:01")+item("OTHER","")+'</channel></rss>';
}
const enabled = {...config,MARKET_HALT_CHECK:"nasdaq"};

test("only a dated trade resumption counts, with a separate recovery window and no exposure of other issues",async t=>{
    t.mock.method(Date,"now",()=>noon);
    const load = createQuoteLoader(async url=>url.hostname === "www.nasdaqtrader.com" ? rss() : JSON.stringify(batch),enabled);
    const raw = await load.load();
    assert.deepEqual(raw.tradingChecks,[{via:"nasdaq",asOf:stamp(noon),market:"scheduled",halted:["AAPL"],recovering:["AMD"]}]);
    const data = quoteResponse(raw,noon);
    assert.equal(data.quotes[0].scenarioReason,"halted");
    assert.equal(data.quotes[0].estimate30m,null);
    assert.equal(data.quotes[1].scenarioReason,"recovering");
    assert.ok(data.quotes[2].estimate30m);
    assert.doesNotMatch(JSON.stringify(data),/OTHER|Resumption|ndaq:/);
    for (const input of [raw,data]) {
        const view = snapshot(input,noon);
        assert.deepEqual(view.excluded.map(q=>q.symbol),["AAPL"]);
        assert.ok(!view.ranked.find(q=>q.symbol==="AMD").estimate30m);
        const older = snapshot(input,noon+181000);
        assert.ok(older.all.every(q=>!q.estimate30m));
        assert.equal(older.all[2].scenarioReason,"halt-check");
    }
});

test("an unavailable, malformed, truncated or expired halt report preserves prices but blocks cases",async t=>{
    t.mock.method(Date,"now",()=>noon);
    for (const response of [null,"not XML",rss().replace(">4<",">5<"),rss().replace("11:09:34","29:99:34"),rss(noon-181000),rss(noon+10000)]) {
        const provider = createQuoteLoader(async url=>{
            if (url.hostname !== "www.nasdaqtrader.com") return JSON.stringify(batch);
            if (!response) throw new Error("offline");
            return response;
        },enabled);
        const data = quoteResponse(await provider.load(),noon);
        assert.ok(data.quotes.every(q=>q.price === 103 && q.scenarioReason === "halt-check" && !q.estimate30m));
        assert.equal(snapshot(data,noon).ranked.length,3);
    }
});

test("halt checks share a one-minute budget even on errors and skip closed sessions and serverless hosts",async t=>{
    let now = noon, requests = 0;
    t.mock.method(Date,"now",()=>now);
    async function request(url,options) {
        if (url.hostname !== "www.nasdaqtrader.com") return JSON.stringify(batch);
        assert.equal(url.href,"https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts");
        assert.equal(options.headers,undefined);
        requests++;
        throw new Error("offline");
    }
    const check = createHaltCheck(request,enabled,SYMBOLS);
    await Promise.all([check(),check(),check()]);
    now += 59999;
    await check();
    assert.equal(requests,1);
    now += 5100;
    await check();
    assert.equal(requests,2);
    for (const host of [{VERCEL:"1"},{NETLIFY:"true"}]) {
        assert.deepEqual(await createHaltCheck(request,{...enabled,...host},SYMBOLS)(),{via:"unavailable"});
    }
    now = Date.parse("2026-12-27T17:00:00Z");
    const data = await createQuoteLoader(request,enabled).load();
    assert.equal(data.tradingChecks,undefined);
    assert.equal(requests,2);
});

test("the authorized batch can veto an open session without a separate data request",async t=>{
    t.mock.method(Date,"now",()=>noon);
    for (const market of ["closed","halted"]) {
        let count = 0;
        const provider = createQuoteLoader(async()=>{
            count++;
            return JSON.stringify({...batch,tradingStatus:{market,asOf:stamp(noon),halted:[],privateField:"omit"}});
        },config);
        const data = quoteResponse(await provider.load(),noon);
        assert.equal(count,1);
        assert.equal(snapshot(data,noon).ranked.length,0);
        assert.ok(data.quotes.every(q=>!q.estimate30m));
        assert.doesNotMatch(JSON.stringify(data),/privateField/);
    }
});

test("the required batch check never treats missing or unrecognized statuses as approval",async t=>{
    t.mock.method(Date,"now",()=>noon);
    for (const tradingStatus of [undefined,{market:"unknown",asOf:stamp(noon),halted:[]},{market:"open",asOf:stamp(noon),halted:["<untrusted>"]}]) {
        const data = await createQuoteLoader(async()=>JSON.stringify({...batch,tradingStatus}),
            {...config,MARKET_HALT_CHECK:"batch"}).load();
        assert.doesNotMatch(JSON.stringify(data),/untrusted/);
        assert.ok(quoteResponse(data).quotes.every(q=>q.scenarioReason === "halt-check" && q.estimate30m === null));
    }
});
