"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const clock = require("../public/market-clock");
const {readQuote, quoteResponse} = require("../market-data");
const {createApp} = require("../backend");

const noon = Date.parse("2026-07-06T16:00:00Z");
function history(time = noon, points = 31) {
    const timestamp = Array.from({length: points}, (_,i) => time/1000 - (points-1-i)*60);
    const close = timestamp.map((_,i) => 100 + (i % 2 ? -.04 : .04) + i*.05);
    return {meta: {symbol:"AAPL", regularMarketPrice:close.at(-1), regularMarketTime:time/1000,
        chartPreviousClose:100, currency:"USD", dataGranularity:"1m", regularMarketDayLow:99,
        regularMarketDayHigh:105, regularMarketVolume:12345},
        timestamp, indicators:{quote:[{close}]}};
}

test("regular hours use Eastern DST, holidays, weekends and the published early close", () => {
    const cases = [
        ["2026-03-06T14:29:59Z","pre","2026-03-06T14:30:00Z"],
        ["2026-03-06T21:00:00Z","post","2026-03-09T13:30:00Z"],
        ["2026-03-09T13:30:00Z","open","2026-03-10T13:30:00Z"],
        ["2026-07-03T15:00:00Z","holiday","2026-07-06T13:30:00Z"],
        ["2026-12-24T17:59:59Z","open","2026-12-28T14:30:00Z"],
        ["2026-12-24T18:00:00Z","post","2026-12-28T14:30:00Z"],
        ["2026-12-27T17:00:00Z","weekend","2026-12-28T14:30:00Z"],
        ["2027-03-26T15:00:00Z","holiday","2027-03-29T13:30:00Z"],
        ["2027-12-31T21:00:00Z","post","2028-01-03T14:30:00Z"]
    ];
    for (const [date,phase,next] of cases) {
        const session = clock.session(Date.parse(date));
        assert.equal(session.phase,phase,date);
        assert.equal(session.nextOpenAt,Date.parse(next),date);
    }
    assert.equal(clock.session(Date.parse("2035-01-03T16:00:00Z")).phase,"unknown");
});

test("dated events expire at publication, keep their sources and do not repeat beyond coverage", () => {
    const now = Date.parse("2026-12-27T16:00:00Z");
    const events = clock.upcoming(now,20);
    assert.equal(events.length,12);
    const [census,dallas,minutes,dividend,jolts] = events;
    assert.equal(census.time,Date.parse("2026-12-28T13:30:00Z"));
    assert.equal(census.href,"https://www.census.gov/econ/indicators/release_schedule.html");
    assert.equal(dallas.time,Date.parse("2026-12-28T15:30:00Z"));
    assert.equal(dallas.href,"https://www.dallasfed.org/research/surveys/tmos");
    assert.equal(minutes.time,Date.parse("2026-12-30T19:00:00Z"));
    assert.equal(minutes.href,"https://www.federalreserve.gov/newsevents/2026-december.htm");
    assert.equal(dividend.date,"2026-12-31");
    assert.equal(dividend.time,null);
    assert.equal(jolts.time,Date.parse("2027-01-05T15:00:00Z"));
    assert.equal(jolts.href,"https://www.bls.gov/schedule/2027/home.htm");
    assert.equal(events.at(-1).time,null);
    assert.equal(events.at(-1).href,clock.sources.fed);
    assert.equal(clock.upcoming(census.time)[0].source,"Dallas Fed");
    assert.equal(clock.upcoming(minutes.time)[0].date,"2026-12-31");
    assert.equal(clock.upcoming(jolts.time)[0].name,"AMD at CES");
    assert.ok(events.every((e,i)=>!i || e.date >= events[i-1].date));
    assert.deepEqual(clock.upcoming(Date.parse("2030-06-01T16:00:00Z")),[]);
});

test("company events retain the announced time, expire once and link to the issuer",()=>{
    const now = Date.parse("2026-12-27T16:00:00Z");
    for (const [symbol,utc,host] of [
        ["AMD","2027-01-05T18:00:00Z","www.amd.com"],
        ["NVDA","2027-01-06T16:30:00Z","investor.nvidia.com"],
        ["JPM","2027-01-14T13:30:00Z","www.jpmorganchase.com"],
        ["NFLX","2027-01-21T21:45:00Z","ir.netflix.net"]
    ]) {
        const event = clock.companyEvent(symbol,now);
        assert.equal(event.time,Date.parse(utc));
        assert.equal(new URL(event.href).hostname,host);
        assert.notEqual(clock.companyEvent(symbol,event.time)?.date,event.date);
    }
    assert.equal(clock.companyEvent("AVGO",now).time,null);
    assert.equal(clock.companyEvent("AVGO",Date.parse("2026-12-31T05:00:00Z")),null);
    assert.equal(clock.companyEvent("AAPL",noon),null);
    assert.equal(clock.companyEvent("NFLX",Date.parse("2026-07-04T12:00:00Z")),null);
});

test("a holiday weekend keeps Thursday's closing auction historical and excludes earlier quotes", () => {
    const now = Date.parse("2026-12-27T15:00:00Z");
    for (const [marketTime,state] of [
        ["2026-12-24T18:00:02Z","historical"], ["2026-12-24T15:30:00Z","stale"],
        ["2026-12-23T21:00:00Z","stale"], ["2026-12-27T15:01:00Z","future"], ["","unknown"]
    ]) assert.equal(clock.quoteState({marketTime},now), state);
});

test("minute-aligned history with a sub-minute last print supports a bounded 30 minute illustration", () => {
    const series = history();
    series.meta.regularMarketTime += 38;
    series.timestamp[30] += 38; // used to miss the exact 30-minute cutoff
    const quote = readQuote("AAPL",series,noon+38000);
    const estimate = quote.estimate30m;
    assert.equal(quote.priceChange, quote.price - 100);
    assert.equal(quote.change, (quote.price-100)/100*100);
    assert.equal(quote.volume,12345);
    assert.equal(quote.dayLow,99);
    assert.equal(estimate.sampleBars,31);
    assert.equal(estimate.lastBarTime,quote.marketTime);
    assert.ok(estimate.low < 0 && estimate.high > 0 && estimate.move > 0);
    assert.equal(estimate.windowChanges[2],(quote.price/100.04-1)*100);
    for (const name of ["low","move","high"]) {
        assert.ok(Math.abs(estimate[name] / quote.price * 100 - estimate[name+"Percent"]) < 1e-10);
    }
    const r = series.indicators.quote[0].close;
    const vol = Math.sqrt(r.slice(1).reduce((n,v,i) => n + Math.log(v/r[i])**2,0));
    assert.equal(estimate.volatilityPercent, vol * 100);
    assert.ok(Math.abs(Math.log1p(estimate.move/quote.price)) <= vol/2 + 1e-12);
    assert.ok(Math.abs(estimate.high - quote.price * Math.expm1(vol*1.5)) < 1e-10);
    assert.equal(estimate.directionalAgreement,3);
    assert.equal(estimate.shrink,.2);
});

test("minute slots accept a final partial update only once and reject a missing anchor or long gap", () => {
    const series = history();
    const prices = series.indicators.quote[0].close;
    series.timestamp.push(noon/1000 + 2);
    prices.push(101.55);
    series.meta.regularMarketTime += 2;
    assert.equal(readQuote("AAPL", series,noon+2000).estimate30m.sampleBars,31);
    prices[7] = null;
    assert.equal(readQuote("AAPL", series,noon+2000).estimate30m.sampleBars,30);
    prices[8] = null;
    assert.equal(readQuote("AAPL", series,noon+2000).scenarioReason,"gaps");
    prices[8] = 100;
    prices[25] = null;
    assert.equal(readQuote("AAPL", series,noon+2000).scenarioReason,"gaps");
});

test("closed, too early, too late, stale, delayed and incoherent sessions suppress estimates", () => {
    for (const [date,reason] of [
        ["2026-12-24T17:30:01Z","near-close"], ["2026-12-24T18:00:00Z","closed"],
        ["2026-12-27T17:00:00Z","closed"], ["2026-07-06T13:55:00Z","opening"],
        ["2026-07-06T19:45:00Z","near-close"], ["2035-04-05T15:00:00Z","calendar"]
    ]) {
        const time = Date.parse(date);
        const quote = readQuote("AAPL",history(time),time);
        assert.equal(quote.estimate30m,null);
        assert.equal(quote.scenarioReason,reason);
    }
    for (const [meta,reason] of [
        [{regularMarketTime:noon/1000-301},"stale"], [{regularMarketTime:noon/1000+1},"future"],
        [{exchangeDataDelayedBy:15},"delayed"], [{currency:"CAD"},"currency"],
        [{dataGranularity:"5m"},"interval"], [{currentTradingPeriod:{regular:{end:noon/1000}}},"session-mismatch"]
    ]) {
        const series = history();
        Object.assign(series.meta,meta);
        assert.equal(readQuote("AAPL",series,noon).scenarioReason,reason);
    }
    const flat = history();
    flat.indicators.quote[0].close.fill(100);
    assert.equal(readQuote("AAPL",flat,noon).scenarioReason,"variation");
    assert.equal(readQuote("AAPL",history(noon,14),noon).estimate30m,null);
    assert.equal(readQuote("MSFT",history(),noon),null);
    assert.equal(readQuote("AAPL",{meta:history().meta},noon).scenarioReason,"missing");
});

test("conflicting simultaneous prints or prices outside a reported daily limit suppress the outlook",()=>{
    const series = history();
    const price = series.meta.regularMarketPrice;
    series.meta.regularMarketPrice = price + .25;
    assert.equal(readQuote("AAPL",series,noon).scenarioReason,"price-mismatch");
    series.meta.regularMarketPrice = price + .001;
    assert.ok(readQuote("AAPL",series,noon).estimate30m);
    series.meta.regularMarketDayHigh = price - .25;
    delete series.meta.regularMarketDayLow;
    assert.equal(readQuote("AAPL",series,noon).scenarioReason,"range-mismatch");
});

test("cache checks session and bar freshness at read time without mutating the stored snapshot", () => {
    const time = Date.parse("2026-07-06T19:29:50Z");
    const data = {quotes:[readQuote("AAPL",history(time),time)]};
    assert.ok(quoteResponse(data,time).quotes[0].estimate30m);
    assert.equal(quoteResponse(data,time + 11000).quotes[0].scenarioReason,"near-close");
    assert.equal(quoteResponse(data,time + 11000).quotes[0].estimate30m,null);
    assert.ok(data.quotes[0].estimate30m);
});

async function server(t, env, fetchImpl) {
    const listener = createApp({env,fetchImpl}).listen(0);
    await new Promise(resolve => listener.once("listening",resolve));
    t.after(()=>new Promise(resolve=>listener.close(resolve)));
    const base = "http://127.0.0.1:" + listener.address().port;
    return (path = "/api/trending-stocks") => fetch(base+path);
}
const config = {MARKET_FEED_NAME:"Test exchange", MARKET_FEED_URL:"https://feed.test/private",
    MARKET_FEED_PUBLIC_URL:"https://publisher.test/quotes", MARKET_FEED_TOKEN:"fixture-only"};

test("configured batch feed requests the tracked set once, keeps credentials server-side, and accepts partial coverage", async t => {
    t.mock.method(Date,"now",()=>noon);
    const series = history();
    let calls = 0;
    const get = await server(t,config,async (url,options) => {
        calls++;
        assert.equal(url.searchParams.get("symbols").split(",").length,12);
        assert.equal(options.headers.Authorization,"Bearer fixture-only");
        assert.equal(options.redirect,"error");
        const record = {symbol:"AAPL",currency:"USD",price:series.meta.regularMarketPrice,previousPrice:100,
            marketTime:new Date(noon).toISOString(),delayMinutes:0,
            bars:series.timestamp.map((s,i)=>({time:new Date(s*1000).toISOString(),close:series.indicators.quote[0].close[i]}))};
        return Response.json({quotes:[null,record,record,{...record,symbol:"EXTRA"}]});
    });
    const data = await (await get()).json();
    assert.equal(calls,1);
    assert.equal(data.source,"Test exchange");
    assert.equal(data.sourceUrl,config.MARKET_FEED_PUBLIC_URL);
    assert.equal(data.quotes.length,1);
    assert.equal(data.quotes[0].status,"recent");
    assert.equal(data.quotes[0].estimate30m.sampleBars,31);
    assert.doesNotMatch(JSON.stringify(data),/fixture-only|feed\.test/);
});
test("disabled, hosted without a license and malformed feed configurations never fall back to another provider",async t=>{
    let calls=0;
    for (const env of [{LIVE_DATA:"false",...config},{VERCEL:"1"},{NETLIFY:"true"},
        {...config,MARKET_FEED_URL:"http://feed.test"},{MARKET_FEED_TOKEN:"fixture-only"}]) {
        const get = await server(t, env, async()=>{calls++;throw new Error("unexpected request");});
        const response = await get();
        assert.ok(response.status >= 500);
        assert.doesNotMatch(await response.text(),/fixture-only|feed\.test/);
    }
    assert.equal(calls,0);
});
test("provider throttle stops fanout, respects Retry-After and recovers with independent symbol failures", async t => {
    let calls=0, now=noon;
    t.mock.method(Date,"now",()=>now);
    const get=await server(t,{},async url=>{
        calls++;
        if(now === noon) return new Response("",{status:429,headers:{"Retry-After":"90"}});
        if(url.pathname.endsWith("/AAPL")) return Response.json({chart:{result:[history(now)]}});
        return new Response("bad data");
    });
    assert.equal((await get()).status,502);
    assert.equal(calls,3);
    now+=65000;
    assert.equal((await get()).status,502);
    assert.equal(calls,3);
    now+=26000;
    const result=await (await get()).json();
    assert.equal(calls,15);
    assert.deepEqual(result.quotes.map(q=>q.symbol),["AAPL"]);
});
test("company news limits symbols, preserves the publisher and coalesces repeated requests", async t => {
    t.mock.method(Date,"now",()=>noon);
    let calls=0;
    const get = await server(t,{},async url=>{
        calls++;
        assert.match(url.searchParams.get("q"),/Apple.*AAPL.*when:5d/);
        return new Response('<rss version="2.0"><channel><title>Test</title><item><title>Apple report</title><pubDate>Mon, 06 Jul 2026 14:15:00 GMT</pubDate><link>https://publisher.test/story</link><source url="https://publisher.test/">Daily Paper</source></item></channel></rss>');
    });
    assert.equal((await get("/api/search?symbol=UNSUPPORTED")).status,400);
    const path="/api/search?symbol=AAPL";
    const results=await Promise.all([get(path),get(path)]);
    const data = await results[0].json();
    assert.equal(data.source,"Google News RSS");
    assert.equal(data.articles[0].publisher,"Daily Paper");
    assert.equal(data.articles[0].link,"https://publisher.test/story");
    assert.equal(calls,1);
});

test("a conflicting day range suppresses just the scenario and keeps the observed quote usable",()=>{
    const series = history();
    series.indicators.quote[0].close[16]=500;
    const quote = readQuote("AAPL",series,noon);
    assert.equal(quote.scenarioReason,"range-mismatch");
    assert.equal(quote.estimate30m,null);
    assert.equal(quote.price,series.meta.regularMarketPrice);
});

test("upstream waiting time is preserved across independent news searches without disclosing the upstream response",async t=>{
    let now=noon,calls=0;
    t.mock.method(Date,"now",()=>now);
    const get=await server(t,{},async()=>{
        calls++;
        return new Response("private upstream diagnostics",{status:503,headers:{"Retry-After":new Date(noon+130000).toUTCString()}});
    });
    const first=await get("/api/search?symbol=JPM");
    assert.equal(first.headers.get("Retry-After"),"130");
    assert.doesNotMatch(await first.text(),/private upstream/);
    now+=61000;
    const blocked=await get("/api/search?q=stocks");
    const payload=await blocked.json();
    assert.equal(payload.code,"provider_wait");
    assert.equal(payload.retryAfterSeconds,69);
    assert.equal(calls,1);
});

test("an invalid attribution link cannot publish a private feed token",async t=>{
    for(const [key,value] of [
        ["MARKET_FEED_PUBLIC_URL","https://publisher.test/?key=fixture-only"],
        ["MARKET_FEED_PUBLIC_URL","https://user:fixture-only@publisher.test"],
        ["MARKET_FEED_NAME","Exchange / fixture-only"]
    ]) {
        let calls=0;
        const get=await server(t,{...config,[key]:value},async()=>{calls++;return Response.json({});});
        const response=await get();
        assert.equal(response.status,502);
        assert.doesNotMatch(await response.text(),/fixture-only|publisher\.test/);
        assert.equal(calls,0);
    }
});

test("company feeds filter unlinked, old or unrelated items before selecting five reports",async t=>{
    t.mock.method(Date,"now",()=>noon);
    const items = [
        ...Array(6).fill(["Other company","unrelated",noon-1000]),
        ["Apple old","old",noon-7*86400000],["AAPL future","future",noon+1000],
        ["Apple invalid","unsafe",noon-2000],["Apple update","new",noon-60000]
    ].map(([title,id,at])=>'<item><title>'+title+'</title><link>'+
        (id==="unsafe"?"javascript:alert(1)":"https://publisher.test/"+id)+'</link><pubDate>'+
        new Date(at).toUTCString()+'</pubDate><source url="https://publisher.test/">Paper</source></item>');
    const get=await server(t,{},async()=>new Response('<rss version="2.0"><channel><title>Company feed</title>'+
        items.join("")+'</channel></rss>'));
    const data=await (await get("/api/search?symbol=AAPL")).json();
    assert.equal(data.articles.length,1);
    assert.equal(data.articles[0].link,"https://publisher.test/new");
    assert.equal(data.articles[0].publisher,"Paper");
    assert.equal(data.articles[0].publishedAt,new Date(noon-60000).toISOString());
});


test("a large price gap between recent inputs suppresses the range even inside the clock tolerance",()=>{
    const series=history();
    series.meta.regularMarketTime+=1;
    const price=series.meta.regularMarketPrice;
    series.meta.regularMarketPrice=price+.02;
    assert.ok(readQuote("AAPL",series,noon+1000).estimate30m);
    series.meta.regularMarketPrice=price+2;
    const quote=readQuote("AAPL",series,noon+1000);
    assert.equal(quote.price,price+2);
    assert.equal(quote.estimate30m,null);
    assert.equal(quote.scenarioReason,"price-gap");
});
test("a print originally ahead of the feed clock never becomes a recent quote in cache",()=>{
    const series=history(noon+10000);
    const future=readQuote("AAPL",series,noon);
    const data={fetchedAt:new Date(noon).toISOString(),quotes:[future]};
    const cached=quoteResponse(data,noon+30000).quotes[0];
    assert.equal(cached.status,"future");
    assert.equal(cached.estimate30m,null);
});


test("observations use percent from the first regular-session print and do not invent missing minutes",()=>{
    const series = history();
    const close = series.indicators.quote[0].close;
    close[3] = null;
    close[18] = null;
    series.meta.regularMarketTime += 31;
    series.timestamp[30] += 31;
    const now = noon+31000;
    const quote = readQuote("AAPL",series,now);
    const trace = quote.observed30m;
    assert.equal(trace.startTime,new Date(noon-30*60000).toISOString());
    assert.equal(trace.endTime,quote.marketTime);
    assert.deepEqual(trace.changes,close.map(p=>p === null ? null : Number(((p/close[0]-1)*100).toFixed(5))));
    assert.ok(!("close" in trace));
    assert.equal(quote.estimate30m.sampleBars,29);
    assert.ok(clock.validObservation(quote,now,clock.session(now)));
    assert.ok(!clock.validObservation(quote,now,clock.session(now),new Date(noon).toISOString()),"a future bar cannot become valid");
    close[19] = null;
    assert.ok(!readQuote("AAPL",series,now).observed30m);
});

test("a closing chart survives a holiday weekend, only for the most recently completed session",()=>{
    const last = Date.parse("2026-12-24T18:00:02Z");
    const weekend = Date.parse("2026-12-27T21:00:00Z");
    const series = history(last);
    const monday = Date.parse("2026-12-28T14:30:00Z");
    series.meta.currentTradingPeriod = {regular:{start:monday/1000,end:monday/1000+6.5*3600}};
    const quote = readQuote("AAPL",series,weekend);
    assert.equal(quote.scenarioReason,"closed");
    assert.equal(quote.estimate30m,null);
    assert.equal(quote.observed30m.changes.length,31);
    const response = {quotes:[quote],fetchedAt:new Date(weekend).toISOString()};
    assert.ok(quoteResponse(response,monday-1).quotes[0].observed30m);
    assert.equal(quoteResponse(response,monday).quotes[0].observed30m,null);
    assert.ok(!readQuote("AAPL",history(last-6*60000),weekend).observed30m);
    assert.ok(!readQuote("AAPL",history(last+60000),weekend).observed30m);
    series.indicators.quote[0].close[15] = null;
    const partial = readQuote("AAPL",series,weekend);
    assert.equal(partial.historyReason,"gaps");
    assert.equal(partial.scenarioReason,"closed");
    assert.equal(quoteResponse({quotes:[partial]},weekend).quotes[0].historyReason,"gaps");
    series.timestamp[30] = last/1000 + 89;
    assert.ok(!readQuote("AAPL",series,weekend).observed30m);
});

test("minute history is useful for delayed, quiet and near-close quotes without any projection",()=>{
    const delayed = history(noon - 15*60000);
    delayed.meta.exchangeDataDelayedBy = 15;
    const quiet = history();
    quiet.indicators.quote[0].close.fill(100);
    quiet.meta.regularMarketPrice = 100;
    const near = Date.parse("2026-07-06T19:48:00Z");
    for (const [series,time,block] of [[delayed,noon,"delayed"],[quiet,noon,"variation"],[history(near),near,"near-close"]]) {
        const quote = readQuote("AAPL",series,time);
        assert.ok(quote.observed30m);
        assert.equal(quote.scenarioReason,block);
        assert.equal(quote.estimate30m,null);
    }
    // An older close expires before the quote, even for a known delayed feed.
    delayed.meta.regularMarketTime += 45;
    const q = readQuote("AAPL",delayed,noon);
    assert.ok(q.observed30m);
    const checked = quoteResponse({quotes:[q]},noon + 301000).quotes[0];
    assert.equal(checked.status,"delayed");
    assert.equal(checked.observed30m,null);
    assert.ok(q.observed30m,"cached data are untouched");
});


test("iCalendar dates preserve source URLs, known instants and all-day entries without invented alarms or durations",()=>{
    const now = Date.parse("2026-12-27T17:00:00Z");
    const full = clock.calendarFile(now);
    assert.ok(full.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
    assert.ok(full.endsWith("END:VCALENDAR\r\n"));
    assert.ok(full.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
    const events = clock.upcoming(now,Infinity);
    const unfolded = full.replaceAll("\r\n ","");
    assert.equal((unfolded.match(/BEGIN:VEVENT/g)||[]).length,events.length);
    const ids = [...unfolded.matchAll(/UID:([^\r]+)/g)].map(x=>x[1]);
    assert.equal(new Set(ids).size,events.length);
    for (const e of events) {
        assert.ok(unfolded.includes("URL:" + e.href + "\r\n"));
        assert.ok(!/[\r\n]/.test(e.href));
    }
    assert.match(unfolded,/DTSTART;VALUE=DATE:20261231\r\nSUMMARY:AVGO dividend payment/);
    assert.match(unfolded,/DTSTART:20261228T153000Z\r\nSUMMARY:Texas manufacturing survey/);
    assert.doesNotMatch(unfolded,/VALARM|ATTENDEE|RRULE|DTEND|ORGANIZER|METHOD:/);
    const single = clock.calendarFile(now,"NFLX","2027-01-21").replaceAll("\r\n ","");
    assert.match(single,/DTSTART:20270121T214500Z\r\nSUMMARY:NFLX earnings interview/);
    assert.match(single,/URL:https:\/\/ir\.netflix\.net\//);
    assert.equal((single.match(/BEGIN:VEVENT/g)||[]).length,1);
    assert.equal(clock.calendarFile(now,"NFLX","2027-01-20"),"");
    assert.equal(clock.calendarFile(Date.parse("2027-01-21T21:45Z"),"NFLX","2027-01-21"),"");
    assert.equal(clock.calendarFile(Date.parse("2032-04-20T15:00Z")),"");
    const summer = clock.calendarFile(Date.parse("2027-07-01T14:00Z"),"JPM","2027-07-13");
    assert.match(summer,/DTSTART:20270713T123000Z/);
});

test("separate index levels are opt-in, cached, coalesced and independent of stock breadth",async t=>{
    let now = noon, active = 0, peak = 0;
    t.mock.method(Date,"now",()=>now);
    const calls = [];
    const get = await server(t,{},async url=>{
        const symbol = decodeURIComponent(url.pathname.split("/").at(-1));
        calls.push(symbol);
        assert.equal(url.searchParams.get("range"),"1d");
        assert.equal(url.searchParams.get("interval"),"5m");
        peak = Math.max(++active,peak);
        await new Promise(done=>setImmediate(done));
        active--;
        const meta = {symbol, instrumentType:symbol === "^DJI" ? "ETF" : "INDEX",currency:"USD",
            regularMarketPrice:4400,chartPreviousClose:4350,regularMarketTime:noon/1000,exchangeDataDelayedBy:0};
        return Response.json({chart:{result:[{meta}]}});
    });
    const path="/api/market-indices";
    const responses=await Promise.all([get(path),get(path),get(path)]);
    assert.equal(responses[0].headers.get("Cache-Control"),"no-store");
    for (const response of responses) {
        assert.equal(response.status,200);
        const data=await response.json();
        assert.deepEqual(data.indices.map(x=>x.symbol),["^GSPC","^IXIC"]);
        assert.equal(data.indices[0].points,50);
        assert.equal(data.indices[0].level,4400);
        assert.equal(data.indices[1].status,"recent");
        assert.match(data.source,/Yahoo/);
        assert.equal(data.quotes,undefined);
        assert.equal(data.indices[0].estimate30m,undefined);
    }
    assert.deepEqual(calls,["^GSPC","^IXIC","^DJI"]);
    assert.equal(peak,1);
    assert.equal((await (await get(path)).json()).cached,true);
    assert.equal(calls.length,3);
    now += 300001;
    const after=await (await get(path)).json();
    assert.equal(after.cached,false);
    assert.equal(after.indices[0].status,"stale");
    assert.equal(calls.length,6);
});

test("licensed batch indexes are optional and a disabled or private feed cannot reach the experimental index service",async t=>{
    t.mock.method(Date,"now",()=>noon);
    let calls=0;
    const fetchImpl=async()=>{
        calls++;
        const quote={symbol:"AAPL",price:101,previousPrice:100,currency:"USD",marketTime:new Date(noon).toISOString()};
        const level={symbol:"^GSPC",level:5800,previousLevel:5900,marketTime:quote.marketTime,privateField:"not-public"};
        return Response.json({quotes:[quote],indices:[level,{...level,symbol:"AAPL"},{...level,symbol:"^DJI",level:0}]});
    };
    for (const env of [{LIVE_DATA:"false"},{NODE_ENV:"production"},{VERCEL:"1"},{ALLOW_YAHOO_FINANCE:"false"},config]) {
        const get=await server(t,env,fetchImpl);
        assert.equal((await get("/api/market-indices")).status,503);
    }
    assert.equal(calls,0);
    const get=await server(t,config,fetchImpl);
    const data=await (await get()).json();
    assert.equal(data.quotes.length,1);
    assert.equal(data.indexLookup,undefined);
    assert.equal(data.indices.length,1);
    assert.equal(data.indices[0].points,-100);
    assert.equal(data.indices[0].status,"recent");
    assert.doesNotMatch(JSON.stringify(data),/not-public|fixture-only/);
    assert.equal(calls,1);
});

test("a provider index throttle stops remaining requests and cools down stock requests to the same host",async t=>{
    let calls=0;
    const get=await server(t,{},async()=>{
        calls++;
        return new Response("discarded",{status:429,headers:{"Retry-After":"125"}});
    });
    for (const path of ["/api/market-indices","/api/trending-stocks","/api/market-indices"]) {
        const response = await get(path);
        assert.equal(response.status,502);
        assert.equal((await response.json()).code,"provider_wait");
    }
    assert.equal(calls,1);
});
