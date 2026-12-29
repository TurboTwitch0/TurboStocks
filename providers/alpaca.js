"use strict";

// Read-only market data. No account, trading or order endpoints.
// https://docs.alpaca.markets/reference/stockbars
// https://docs.alpaca.markets/docs/market-data-faq
const clock = require("../public/market-clock");
const minute = 60000;
const positive = value => Number.isFinite(value) && value > 0;
const stamp = ms => new Date(ms).toISOString();

function settings(env) {
    const key = env.ALPACA_DATA_KEY_ID;
    const secret = env.ALPACA_DATA_SECRET_KEY;
    const delay = env.ALPACA_SIP_DELAY_MINUTES;
    if (!key || !secret || ![key,secret].every(value=>typeof value === "string" && /^[!-~]{1,512}$/.test(value)) ||
        !["0","15"].includes(delay)) throw new Error("Incomplete market data settings");
    return {
        headers:{"APCA-API-KEY-ID":key,"APCA-API-SECRET-KEY":secret},
        delay:Number(delay)
    };
}

function interval(now,delay) {
    const session = clock.session(now);
    if (session.phase === "unknown" || !session.expectedDate) return null;
    const open = clock.easternTime(session.expectedDate,570);
    const prior = clock.session(open-1).expectedDate;
    if (!prior) return null;
    const through = Math.min(Math.floor(now / minute)*minute - delay*minute,session.lastCloseAt);
    return {
        date:session.expectedDate, prior, open, through,
        // A 150-minute lookback covers the current window and up to three
        // completed comparisons. 160 minutes leaves room for late prints.
        start:Math.max(open,through - 160*minute),
        end:through - minute
    };
}

// Alpaca timestamps a bar at the start of [t,t+1m). Use the right boundary as
// the through-time for a completed interval, never an inferred last trade time.
function normalize(symbol,daily,minutes,range,delay,readQuote,now) {
    if (!Array.isArray(daily) || !Array.isArray(minutes) || minutes.length > 160) return null;
    const onDay = date => daily.filter(bar=>{
        const start = clock.timestamp(bar?.t);
        if (!Number.isFinite(start)) return false;
        const local = clock.local(start);
        return local.date === date && local.minutes === 0 && start % minute === 0;
    });
    const previous = onDay(range.prior);
    if (previous.length !== 1 || !positive(previous[0].c)) return null;
    const timestamps = [], prices = [];
    let last = -Infinity;
    for (const bar of minutes) {
        const start = clock.timestamp(bar?.t);
        if (!Number.isFinite(start) || start % minute !== 0 || start <= last) return null;
        last = start;
        if (start < range.start || start > range.end || !positive(bar.c)) continue;
        timestamps.push((start + minute) / 1000);
        prices.push(bar.c);
    }
    if (!prices.length) return null;
    return readQuote(symbol,{
        barEnd:true,
        meta:{
            symbol, currency:"USD", dataGranularity:"1m", chartPreviousClose:previous[0].c,
            regularMarketPrice:prices.at(-1),regularMarketTime:timestamps.at(-1),
            exchangeDataDelayedBy:delay
        },
        timestamp:timestamps,indicators:{quote:[{close:prices}]}
    },now);
}

async function loadAlpaca(requestText,env,symbols,readQuote,signal) {
    const {headers,delay} = settings(env);
    const now = Date.now();
    const range = interval(now,delay);
    if (!range) throw new Error("Exchange dates unavailable");
    const source = {
        source:"Alpaca · US SIP", sourceUrl:"https://docs.alpaca.markets/docs/about-market-data-api",
        expectedSymbols:symbols.length
    };
    if (range.end < range.start) return {...source,quotes:[],fetchedAt:stamp(now),
        firstIntervalAt:stamp(range.open + (1 + delay)*minute)};
    async function getBars(timeframe,start,end) {
        const url = new URL("https://data.alpaca.markets/v2/stocks/bars");
        url.search = new URLSearchParams({
            symbols:symbols.join(","), timeframe, start:stamp(start), end:stamp(end),
            currency:"USD", adjustment:"split", feed:"sip", sort:"asc", limit:"5000"
        }).toString();
        const payload = JSON.parse(await requestText(url,{signal,headers}));
        if (!payload?.bars || typeof payload.bars !== "object" || Array.isArray(payload.bars) || payload.next_page_token) {
            throw new Error("Incomplete bars response");
        }
        return payload.bars;
    }
    // One small request for previous regular closes, then one for all minute
    // series. Share the deadline and stop on a failure or a rate limit.
    // Avoid a developing daily bar, which could include trades beyond a
    // delayed cutoff. Session highs, lows and volume stay absent on this feed.
    const daily = await getBars("1Day",clock.easternTime(range.prior,0),clock.easternTime(range.prior,1439));
    const minutes = await getBars("1Min",range.start,range.end);
    const quotes = symbols.map(symbol=>normalize(symbol,daily[symbol],minutes[symbol],range,delay,readQuote,now)).filter(Boolean);
    if (!quotes.length) throw new Error("No comparable regular-session bars");
    return {...source,quotes,fetchedAt:stamp(Date.now())};
}
module.exports = {loadAlpaca};
