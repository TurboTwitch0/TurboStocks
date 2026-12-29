"use strict";

const Parser = require("rss-parser");
const clock = require("../public/market-clock");

// Optional safety check. Feed contents stay on the server. Return only the
// applicability of the guard to our fixed universe, never the publisher's feed.
const source = "https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts";
const parser = new Parser({customFields:{
    feed:["pubDate","ndaq:numItems"],
    item:["ndaq:IssueSymbol","ndaq:HaltDate","ndaq:HaltTime","ndaq:ResumptionDate","ndaq:ResumptionTradeTime"]
}});

function eastern(date,time) {
    const day = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(date);
    const stamp = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(\.\d{1,3})?$/.exec(time);
    if (!day || !stamp) throw new Error("Unverified halt time");
    const iso = day[3]+"-"+day[1]+"-"+day[2];
    if (!Number.isFinite(clock.timestamp(iso+"T00:00:00Z"))) throw new Error("Unverified halt date");
    return clock.easternTime(iso,Number(stamp[1])*60+Number(stamp[2])) + Number(stamp[3]+(stamp[4]||""))*1000;
}

function fresh(at) {
    const age = Date.now() - at;
    return age >= 0 && age <= 180000;
}

async function readHalts(xml,symbols) {
    const feed = await parser.parseString(xml);
    const published = Date.parse(feed.pubDate);
    const count = feed["ndaq:numItems"];
    if (feed.title !== "NASDAQTrader.com" || !/^\d+$/.test(count) || Number(count) !== feed.items.length ||
        !fresh(published) || !/ GMT$/.test(feed.pubDate)) throw new Error("Unverified halt report");
    const halted = new Set(), recovering = new Set();
    for (const item of feed.items) {
        const symbol = item["ndaq:IssueSymbol"]?.trim();
        if (!symbol) throw new Error("Unidentified halt");
        if (!symbols.has(symbol)) continue;
        const start = eastern(item["ndaq:HaltDate"],item["ndaq:HaltTime"]);
        // Quoting can restart before trading. Never use ResumptionQuoteTime.
        const trade = item["ndaq:ResumptionTradeTime"];
        const end = trade ? eastern(item["ndaq:ResumptionDate"],trade) : Infinity;
        if (end < start) throw new Error("Unexpected halt interval");
        if (end >= published) halted.add(symbol);
        else if (end > published - 30*60000) recovering.add(symbol);
    }
    return {via:"nasdaq",asOf:new Date(published).toISOString(),market:"scheduled",halted:[...halted],recovering:[...recovering]};
}

function batchStatus(raw,symbols) {
    const list = values=>Array.isArray(values) && values.every(symbol=>symbols.has(symbol));
    if (!["open","closed","halted"].includes(raw?.market) || !fresh(clock.timestamp(raw.asOf)) ||
        !list(raw.halted) || !list(raw.recovering ?? [])) return {via:"feed"};
    return {via:"feed",asOf:raw.asOf,market:raw.market,halted:[...new Set(raw.halted)],recovering:[...new Set(raw.recovering)]};
}

function createHaltCheck(requestText,env,symbols) {
    let pending, next = 0, last;
    return async function check() {
        // One long-running process can enforce the publisher's one-minute
        // minimum. Serverless instances must use a shared batch integration.
        if (env.MARKET_HALT_CHECK !== "nasdaq" || env.VERCEL || env.NETLIFY) return {via:"unavailable"};
        if (pending) return pending;
        if (Date.now() < next) return last;
        next = Date.now() + 65000;
        pending = (async()=>{
            try {
                const xml = await requestText(new URL(source),{signal:AbortSignal.timeout(4000)});
                last = await readHalts(xml,symbols);
            } catch {
                last = {via:"nasdaq"};
            }
            return last;
        })().finally(()=>pending=null);
        return pending;
    };
}

module.exports = {createHaltCheck,batchStatus};
