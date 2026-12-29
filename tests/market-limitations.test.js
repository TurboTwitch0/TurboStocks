"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {readQuote,quoteResponse} = require("../market-data");
const clock = require("../public/market-clock");
const context = require("../public/market-context");

const open = Date.parse("2026-12-29T14:30:00Z");
const minute = 60000;
const now = open + 150 * minute + 37000;
const iso = ms => new Date(ms).toISOString();

function tape() {
    const timestamp = Array.from({length:151},(_,i)=>open / 1000 + i*60);
    timestamp[150] += 37;
    const close = timestamp.map((_,i)=>Number((120 + i*.02 + Math.sin(i/3)*.4).toFixed(4)));
    return {
        meta:{symbol:"AAPL",currency:"USD",chartPreviousClose:120,
            regularMarketTime:now/1000,regularMarketPrice:close.at(-1),dataGranularity:"1m"},
        timestamp,indicators:{quote:[{close}]}
    };
}

test("displayed cents reconcile sub-cent starting prices and targets in both directions",()=>{
    assert.equal(context.dollarDifference(63.584,63.455),.12);
    assert.equal(context.dollarDifference(63.214,63.455),-.25);
    assert.equal(context.dollarDifference(100.005,99.995),.01);
    assert.equal(context.dollarDifference(1.001,1.004),0);
    assert.equal(context.dollarDifference(1015.125,1001.105),14.02);
});

test("gaps with real endpoints leave a partial, accessible trace outside estimates and rankings",()=>{
    const series = tape();
    const prices = series.indicators.quote[0].close;
    for (const i of [122,124,125,126,133,145]) prices[i] = null;
    const q = readQuote("AAPL",series,now);
    assert.equal(q.scenarioReason,"gaps");
    assert.equal(q.estimate30m,null);
    assert.equal(q.partial30m.changes[25],null);
    assert.equal(q.partial30m.changes[30],Number(((prices[150]/prices[120]-1)*100).toFixed(5)));
    assert.equal(q.partial30m.changes.filter(Number.isFinite).length,25);
    const data = {quotes:[q],fetchedAt:iso(now)};
    const fresh = quoteResponse(data,now);
    assert.ok(fresh.quotes[0].partial30m);
    const view = context.snapshot(fresh,now);
    assert.equal(view.ranked[0].partial30m.changes[4],null);
    assert.equal(view.ranked[0].observed30m,null);
    assert.equal(context.intradayBreadth(view),null);
    assert.equal(context.snapshot(fresh,now+301000).all[0].partial30m,null);
    assert.equal(quoteResponse(data,now+301000).quotes[0].partial30m,null);
    assert.ok(!clock.validPartial(q,now,clock.session(now),iso(now-1000)));
    const tampered = structuredClone(fresh);
    tampered.quotes[0].partial30m.changes[30]=null;
    assert.equal(context.snapshot(tampered,now).ranked[0].partial30m,null);
    prices[120] = null;
    assert.ok(!readQuote("AAPL",series,now).partial30m);
});

test("a partial chart requires a majority of genuine observations and a consistent day range",()=>{
    const series = tape();
    const prices = series.indicators.quote[0].close;
    prices.fill(null,121,136);
    assert.ok(readQuote("AAPL",series,now).partial30m);
    prices[136] = null;
    assert.ok(!readQuote("AAPL",series,now).partial30m);
    prices[136] = 600;
    series.meta.regularMarketDayHigh = 200;
    assert.equal(readQuote("AAPL",series,now).historyReason,"range-mismatch");
    assert.ok(!readQuote("AAPL",series,now).partial30m);
});

test("earlier checks reconstruct the same base using only the preceding 30 minutes",()=>{
    const series = tape();
    const prices = series.indicators.quote[0].close;
    const q = readQuote("AAPL",series,now);
    const review = context.earlierReview(q);
    assert.equal(review.windows.length,3);
    assert.deepEqual(review.windows.map(row=>row.end),[60,90,120].map(i=>open+i*minute));
    const first = review.windows[0];
    const slice = {timestamp:series.timestamp.slice(0,31),indicators:{quote:[{close:prices.slice(0,31)}]},
        meta:{...series.meta,regularMarketTime:first.start/1000,regularMarketPrice:prices[30]}};
    const atStart = readQuote("AAPL",slice,first.start);
    assert.equal(first.base,atStart.estimate30m.movePercent);
    assert.equal(first.actual,(prices[60] / prices[30] - 1) * 100);
    assert.equal(review.meanError,review.windows.reduce((v,row)=>v + Math.abs(row.base-row.actual),0)/3);
    assert.equal(review.flatError,review.windows.reduce((v,row)=>v + Math.abs(row.actual),0)/3);
    prices[60] += 3;
    const changed = context.earlierReview(readQuote("AAPL",series,now)).windows[0];
    assert.equal(changed.base,first.base,"future prices cannot change the earlier base");
    assert.notEqual(changed.actual,first.actual);
    assert.equal(context.earlierReview(atStart),null,"no complete held-out half hour yet");
});

test("earlier checks skip gaps and cannot survive expiry, invalid periods or a closed session",()=>{
    const series = tape();
    series.indicators.quote[0].close[45] = null;
    const quote = readQuote("AAPL",series,now);
    assert.equal(context.earlierReview(quote).windows.length,1);
    const data = {quotes:[quote],fetchedAt:iso(now)};
    assert.equal(context.earlierReview(context.snapshot(data,now+301000).all[0]),null);
    assert.equal(context.earlierReview(quoteResponse(data,open+390*minute).quotes[0]),null);
    const row = quote.estimate30m.review[0];
    row.endTime = iso(now+minute);
    assert.equal(context.earlierReview(quote),null);
    row.endTime = iso(open + 120 * minute);
    row.base = Infinity;
    assert.equal(context.earlierReview(quote),null);
});

test("NYSE published holidays and early closes cover 2029 and stop at the calendar boundary",()=>{
    const at = (date,time="16:00")=>clock.session(Date.parse(date+"T"+time+":00Z"));
    for (const day of ["01-01","01-15","02-19","03-30","05-28","06-19","07-04","09-03","11-22","12-25"]) {
        assert.equal(at("2029-"+day).phase,"holiday",day);
    }
    assert.equal(at("2028-07-04").phase,"holiday");
    assert.equal(at("2028-07-05").phase,"open");
    assert.equal(at("2029-07-03","17:00").nextOpenAt,Date.parse("2029-07-05T13:30:00Z"));
    for (const [day,end] of [["07-03","17:00"],["11-23","18:00"],["12-24","18:00"]]) {
        assert.equal(at("2029-"+day).earlyClose,true);
        assert.equal(at("2029-"+day,end).phase,"post");
    }
    assert.equal(at("2029-12-31").nextOpenAt,null);
    assert.equal(at("2030-01-02").phase,"unknown");
});
