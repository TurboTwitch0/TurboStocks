"use strict";
const MarketClock = require("./public/market-clock");
const {createHaltCheck,batchStatus} = require("./providers/trading-status");
const {loadAlpaca} = require("./providers/alpaca");
const {indexNames, indexLevels} = require("./public/market-context");
const SYMBOLS = new Map([
    ["AAPL","Apple"], ["MSFT","Microsoft"], ["NVDA","NVIDIA"], ["AMD","AMD"],
    ["TSLA","Tesla"], ["AMZN","Amazon"], ["GOOGL","Alphabet"], ["META","Meta Platforms"],
    ["NFLX","Netflix"], ["AVGO","Broadcom"], ["PLTR","Palantir"], ["JPM","JPMorgan"]
]);

function number(value) {
    if (typeof value === "number") return value;
    return typeof value === "string" && /^[-+]?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
}
const positive = value => Number.isFinite(value) && value > 0;
function epoch(iso) {
    return MarketClock.timestamp(iso) / 1000;
}
function isoTime(time) {
    const date = new Date(time * 1000);
    return positive(time) && Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function observationWindow(quote, series, period, session) {
    if (series.meta?.dataGranularity && series.meta.dataGranularity !== "1m") return {reason: "interval"};
    const start = number(series.meta?.currentTradingPeriod?.regular?.start);
    const end = number(series.meta?.currentTradingPeriod?.regular?.end);
    // A weekend request may include *next* session metadata. Only compare
    // periods for the day being observed, or the current open session.
    const sameSession = !positive(start) || Math.abs(start * 1000 - period.openAt) < 12 * 3600000;
    if ((session.isOpen || sameSession) && ((positive(start) && start * 1000 !== period.openAt) ||
        (positive(end) && end * 1000 !== period.closeAt))) {
        return {reason: "session-mismatch"};
    }
    const timestamps = series.timestamp;
    const prices = series.indicators?.quote?.[0]?.close;
    if (!Array.isArray(prices) || !Array.isArray(timestamps) || prices.length !== timestamps.length) {
        return {reason: "missing"};
    }
    const bars = new Map();
    let last = null;
    for (let i = Math.max(0, timestamps.length - 42); i < timestamps.length; i++) {
        const time = number(timestamps[i]);
        const price = number(prices[i]);
        if (!positive(time) || !positive(price) || time * 1000 < period.openAt) continue;
        if (time * 1000 > period.latest || (last && time <= last.time)) return {reason: "order"};
        // The chart API can append a live print at :ss after minute-aligned history.
        // Bin by exchange minute, count that minute once, and retain the actual as-of time.
        const slot = Math.floor(time / 60);
        if (bars.has(slot) && i !== timestamps.length - 1) return {reason: "interval"};
        last = {slot, time, price};
        bars.set(slot, last);
    }
    if (!last) return {reason: "missing"};
    if (last.time * 1000 < period.earliest || Math.abs(epoch(quote.marketTime) - last.time) > 120) {
        return {reason: "bars-stale"};
    }
    const recent = [...bars.values()].filter(bar => bar.slot >= last.slot - 30);
    const periods = [5, 15, 30];
    const anchors = periods.map(minutes => bars.get(last.slot - minutes));
    // A sparse sequence can illustrate observed trades without meeting the
    // stricter model requirements. Never shift the start to fill a missing anchor.
    if (!anchors[2] || recent.length < 16) return {reason:"gaps"};
    const incomplete = anchors.some(bar => !bar) || recent.length < 29 ||
        recent.some((bar, i) => i && bar.slot - recent[i-1].slot > 2);

    // Price metadata is often rounded to cents, while minute closes may retain
    // extra decimals. A discrepancy larger than that suggests mismatched series.
    const lowPrint = number(series.meta?.regularMarketDayLow);
    const highPrint = number(series.meta?.regularMarketDayHigh);
    const outsideRange = price => (positive(lowPrint) && price < lowPrint - .01) ||
        (positive(highPrint) && price > highPrint + .01);
    if (outsideRange(quote.price) || recent.some(bar=>outsideRange(bar.price))) {
        return {reason:"range-mismatch"};
    }

    const squared = recent.slice(1).reduce((sum,bar,i) => sum + Math.log(bar.price / recent[i].price) ** 2, 0);
    const volatility = Math.sqrt(squared);
    if (Math.abs(quote.price - last.price) > .0100001) {
        if (!volatility) return {reason:"variation"};
        if (epoch(quote.marketTime) === last.time) return {reason:"price-mismatch"};
        // If even the two freshest inputs are a whole stress case apart,
        // the trend from the bars is a poor basis for the newer price.
        if (Math.abs(Math.log(quote.price / last.price)) > volatility) return {reason:"price-gap"};
    }

    // Publish changes relative to the first print, never a raw bar feed.
    // Keep absent minutes explicit so the chart never fills in a gap.
    const first = recent[0];
    const changes = Array(31).fill(null);
    for (const bar of recent) {
        const value = (bar.price / first.price - 1) * 100;
        if (!Number.isFinite(value) || value <= -100) return {reason:"variation"};
        changes[bar.slot - first.slot] = Number(value.toFixed(5));
    }
    const observed30m = {startTime:isoTime(first.time), endTime:isoTime(last.time), changes};
    if (incomplete) return {reason:"gaps", partial30m:observed30m};
    return {observed30m, recent, last, periods, anchors, volatility};
}

function intraday(quote, series, now) {
    const session = MarketClock.session(now);
    const block = MarketClock.scenarioBlock(quote, now, session);
    const period = MarketClock.observationPeriod(quote,now,session);
    if (!period) {
        const status = MarketClock.quoteState(quote,now,session);
        const historyReason = quote.currency !== "USD" ? "currency" :
            ["recent","delayed"].includes(status) ? "opening" : status;
        return {historyReason, scenarioReason:block || "missing"};
    }
    const window = observationWindow(quote,series,period,session);
    if (window.reason) return {historyReason:window.reason, scenarioReason:block || window.reason,
        ...(window.partial30m ? {partial30m:window.partial30m} : {})};
    const {observed30m, recent, last, periods, anchors, volatility} = window;
    if (block) return {observed30m, scenarioReason:block};

    const estimate30m = calculateCases(quote.price, recent, last, periods, anchors, volatility);
    if (!estimate30m) return {observed30m, scenarioReason:"variation"};
    const review = reviewEarlierWindows(series, period, Math.min(last.time,epoch(quote.marketTime)));
    if (review.length) estimate30m.review = review;
    return {observed30m, scenarioReason:null, estimate30m};
}

function calculateCases(price, recent, last, periods, anchors, volatility) {
    const rates = anchors.map((bar,i) => Math.log(last.price / bar.price) / periods[i]);
    const trend = rates[0] * .5 + rates[1] * .3 + rates[2] * .2;
    const agreement = trend === 0 ? 0 : rates.filter(rate => Math.sign(rate) === Math.sign(trend)).length;
    const shrink = agreement === 3 ? .2 : agreement === 2 ? .1 : .04;
    // The observed 30-minute scale is a stress case, without probabilities.
    const base = Math.max(-volatility / 2, Math.min(volatility / 2, trend * 30 * shrink));
    const returns = [base - volatility, base, base + volatility].map(Math.expm1);
    const [low, move, high] = returns.map(value => price * value);
    if (![low, move, high, volatility].every(Number.isFinite) || Math.min(move-low, high-move) < .01 ||
        price + low <= 0 || !Number.isFinite(price + high)) return null;
    if (!returns.every(value=>Number.isFinite(value*100))) return null;
    const closes = recent.map(bar => bar.price);
    return {
        horizonMinutes: 30, move, low, high,
        lowPercent: returns[0]*100, movePercent: returns[1]*100, highPercent: returns[2]*100,
        directionalAgreement: agreement, sampleBars: recent.length, observedMinutes: 30,
        lastBarTime: isoTime(last.time), lastClose: last.price,
        windowChanges: anchors.map(bar => (last.price / bar.price - 1) * 100),
        recentLow: Math.min(...closes), recentHigh: Math.max(...closes),
        volatilityPercent: volatility * 100, shrink
    };
}

// A small, chronological comparison, never a fitting step. For each completed
// half hour, the model sees only the preceding 31 closes. The outcome is read
// *after* the base calculation. Skip interrupted hours and partial current bars.
function reviewEarlierWindows(series, period, cutoff) {
    const first = period.openAt / 1000 + (series.barEnd ? 60 : 0);
    const completedEnds = Math.floor((cutoff - 60 - first) / 1800);
    if (completedEnds < 2) return [];
    const {timestamp} = series, prices = series.indicators.quote[0].close;
    const points = new Map();
    let latest = 0;
    for (let i = Math.max(0,timestamp.length - 160); i < timestamp.length; i++) {
        const time = number(timestamp[i]), price = number(prices[i]);
        if (!positive(time) || time < first || time > cutoff - 60) continue;
        if (time <= latest) return [];
        latest = time;
        if (time % 60 || !positive(price)) continue;
        points.set(time,{price,time});
    }
    const rows = [];
    for (let k = Math.max(2,completedEnds - 2); k <= completedEnds; k++) {
        const end = first + k * 1800, start = end - 1800;
        const past = Array.from({length:31},(_,i)=>points.get(start - 1800 + 60*i));
        if (past.some(bar=>!bar)) continue;
        const last = past[30];
        const scale = Math.sqrt(past.slice(1).reduce((sum,bar,i)=>
            sum + Math.log(bar.price / past[i].price) ** 2, 0));
        const estimate = calculateCases(last.price,past,last,[5,15,30],[past[25],past[15],past[0]],scale);
        if (!estimate) continue;
        const outcome = Array.from({length:30},(_,i)=>points.get(start + 60*(i+1)));
        if (outcome.some(bar=>!bar)) continue;
        const actual = (outcome.at(-1).price / last.price - 1) * 100;
        if (!Number.isFinite(actual) || actual <= -100) continue;
        rows.push({startTime:isoTime(start), endTime:isoTime(end), base:estimate.movePercent, actual});
    }
    return rows;
}

function readQuote(symbol, series, now = Date.now()) {
    const meta = series?.meta;
    if (!SYMBOLS.has(symbol) || !meta || (meta.symbol && meta.symbol !== symbol)) return null;
    const price = number(meta.regularMarketPrice);
    const previousPrice = number(meta.chartPreviousClose ?? meta.previousClose);
    const priceChange = price - previousPrice;
    const change = priceChange / previousPrice * 100;
    if (!positive(price) || !positive(previousPrice) || !Number.isFinite(change)) return null;
    const delay = number(meta.exchangeDataDelayedBy);
    const volume = number(meta.regularMarketVolume);
    const low = number(meta.regularMarketDayLow), high = number(meta.regularMarketDayHigh);
    const quote = {
        symbol, name: SYMBOLS.get(symbol), price, previousPrice, priceChange, change,
        ...(series.barEnd ? {priceBasis:"minute-close"} : {}),
        marketTime: isoTime(number(meta.regularMarketTime)),
        currency: typeof meta.currency === "string" && /^[A-Z]{3}$/.test(meta.currency) ? meta.currency : "Unknown",
        delayMinutes: Number.isFinite(delay) && delay >= 0 && delay <= 1440 ? delay : null,
        estimate30m: null
    };
    if (positive(low) && low <= price && positive(high) && high >= price) {
        quote.dayLow = low;
        quote.dayHigh = high;
    }
    if (Number.isSafeInteger(volume) && volume >= 0) quote.volume = volume;
    return {...quote, ...intraday(quote, series, now)};
}

// Opt-in HTTPS batch adapter for a licensed feed. Never reflect configuration,
// request headers or the upstream URL in API errors or public metadata.
function httpsUrl(value) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid feed configuration");
    return url;
}
function fromBatch(record) {
    const bars = Array.isArray(record.bars) ? record.bars : [];
    return readQuote(record.symbol, {
        meta: {
            symbol: record.symbol, currency: record.currency, regularMarketPrice: record.price,
            chartPreviousClose: record.previousPrice, regularMarketTime: epoch(record.marketTime),
            exchangeDataDelayedBy: record.delayMinutes, regularMarketVolume: record.volume,
            regularMarketDayHigh: record.dayHigh, regularMarketDayLow: record.dayLow,
            dataGranularity: record.interval
        },
        timestamp: bars.map(bar => epoch(bar?.time)),
        indicators: {quote: [{close: bars.map(bar => bar?.close)}]}
    });
}

function createQuoteLoader(requestText, env) {
    const batch = !!(env.MARKET_FEED_URL || env.MARKET_FEED_TOKEN || env.MARKET_FEED_NAME || env.MARKET_FEED_PUBLIC_URL);
    const alpaca = !!(env.ALPACA_DATA_KEY_ID || env.ALPACA_DATA_SECRET_KEY || env.ALPACA_SIP_DELAY_MINUTES);
    const configured = batch || alpaca || !!env.MARKET_FEED_PROVIDER;
    const hosted = env.VERCEL || env.NETLIFY || env.NODE_ENV === "production";
    const allowExperimental = env.ALLOW_YAHOO_FINANCE === "true" ||
        (!hosted && env.ALLOW_YAHOO_FINANCE !== "false");
    const yahoo = {source:"Yahoo Finance · experimental unofficial integration",sourceUrl:"https://finance.yahoo.com/"};
    // A user can request the three broad indexes separately. There is no
    // index traffic during ordinary stock refreshes. Keep these requests
    // sequential, and stop immediately on a provider cooldown.
    async function loadIndices() {
        if (configured || !allowExperimental) throw new Error("Separate index lookup unavailable");
        const signal = AbortSignal.timeout(8000);
        const indices = [];
        let interruption;
        for (const symbol of Object.keys(indexNames)) {
            if (signal.aborted) break;
            try {
                const url = new URL("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol));
                url.searchParams.set("range","1d");
                url.searchParams.set("interval","5m");
                const meta = JSON.parse(await requestText(url,{signal})).chart?.result?.[0]?.meta;
                if (meta?.symbol !== symbol || meta.instrumentType !== "INDEX" || meta.currency !== "USD") continue;
                indices.push({symbol,level:number(meta.regularMarketPrice),
                    previousLevel:number(meta.chartPreviousClose ?? meta.previousClose),
                    delayMinutes:number(meta.exchangeDataDelayedBy), marketTime:isoTime(number(meta.regularMarketTime))});
            } catch (error) {
                if (error.retryAt || error.status === 429) { interruption = error; break; }
            }
        }
        const levels = indexLevels({indices});
        if (!levels.length) throw interruption || new Error("Index levels unavailable");
        return {...yahoo, fetchedAt:new Date(Date.now()).toISOString(), indices:levels};
    }
    const haltCheck = createHaltCheck(requestText,env,SYMBOLS);
    async function load() {
        const includeHalts = env.MARKET_HALT_CHECK && MarketClock.session().isOpen;
        const [data,extra] = await Promise.all([loadPrices(),
            includeHalts && env.MARKET_HALT_CHECK !== "batch" ? haltCheck() : null]);
        const checks = data.tradingChecks || [];
        if (extra) checks.push(extra);
        if (includeHalts && !checks.length) checks.push({via:"feed"});
        if (checks.length) data.tradingChecks = checks;
        return data;
    }
    async function loadPrices() {
        const signal = AbortSignal.timeout(8000);
        let quotes, source, sourceUrl, interruption, indices, tradingChecks;
        if (env.MARKET_FEED_PROVIDER === "alpaca" && !batch) {
            return loadAlpaca(requestText,env,[...SYMBOLS.keys()],readQuote,signal);
        }
        if (alpaca || (env.MARKET_FEED_PROVIDER && env.MARKET_FEED_PROVIDER !== "batch")) {
            throw new Error("Conflicting market feed settings");
        }
        if (configured) {
            const url = httpsUrl(env.MARKET_FEED_URL);
            source = env.MARKET_FEED_NAME?.trim().slice(0, 80);
            const publicUrl = httpsUrl(env.MARKET_FEED_PUBLIC_URL);
            if (!source || publicUrl.search || publicUrl.hash ||
                (env.MARKET_FEED_TOKEN && (source.includes(env.MARKET_FEED_TOKEN) || publicUrl.href.includes(env.MARKET_FEED_TOKEN)))) {
                throw new Error("Invalid public attribution");
            }
            sourceUrl = publicUrl.href;
            url.searchParams.set("symbols", [...SYMBOLS.keys()].join(","));
            const headers = env.MARKET_FEED_TOKEN ? {Authorization: "Bearer " + env.MARKET_FEED_TOKEN} : {};
            const payload = JSON.parse(await requestText(url, {signal, headers}));
            indices = indexLevels(payload);
            if (payload?.tradingStatus !== undefined) tradingChecks = [batchStatus(payload.tradingStatus,SYMBOLS)];
            const found = new Map();
            for (const record of Array.isArray(payload?.quotes) ? payload.quotes : []) {
                if (!SYMBOLS.has(record?.symbol) || found.has(record.symbol)) continue;
                const quote = fromBatch(record);
                if (quote) found.set(quote.symbol, quote);
            }
            quotes = [...found.values()];
        } else {
            ({source,sourceUrl} = yahoo);
            const pending = [...SYMBOLS.keys()];
            const found = new Map();
            // One shared deadline and at most three requests in flight. A 429
            // stops the queue and the request layer honors the host's cooldown.
            async function worker() {
                while (pending.length && !signal.aborted) {
                    const symbol = pending.shift();
                    try {
                        const url = new URL("https://query1.finance.yahoo.com/v8/finance/chart/" + symbol);
                        url.searchParams.set("range", "1d");
                        url.searchParams.set("interval", "1m");
                        const payload = JSON.parse(await requestText(url, {signal}));
                        const quote = readQuote(symbol, payload.chart?.result?.[0]);
                        if (quote) found.set(symbol, quote);
                    } catch (error) {
                        if (error.retryAt || error.status === 429) {
                            interruption = error;
                            pending.length = 0;
                        }
                    }
                }
            }
            await Promise.all([worker(), worker(), worker()]);
            quotes = [...SYMBOLS.keys()].map(symbol => found.get(symbol)).filter(Boolean);
        }
        if (!quotes.length) throw interruption || new Error("Quotes unavailable");
        return {source, sourceUrl, expectedSymbols: SYMBOLS.size, fetchedAt: new Date(Date.now()).toISOString(),
            quotes, ...(tradingChecks ? {tradingChecks} : {}), ...(configured ? {indices} : {indexLookup:true})};
    }
    return {enabled: configured || allowExperimental, load, loadIndices:!configured && allowExperimental ? loadIndices : null};
}

function quoteResponse(data, now = Date.now()) {
    const session = MarketClock.session(now);
    const checks = MarketClock.tradingChecks(data,now,session);
    return {...data, session, quotes: data.quotes.map(raw => {
        const quote = MarketClock.checkTrading(raw,checks);
        // Never let a future print age into the current session while cached.
        if (quote.scenarioReason === "future" || epoch(quote.marketTime) > epoch(data.fetchedAt)) {
            return {...quote, status:"future", partial30m:null, observed30m:null, historyReason:"future", estimate30m:null, scenarioReason:"future"};
        }
        const reason = MarketClock.scenarioBlock(quote, now, session);
        const status = MarketClock.quoteState(quote, now, session);
        const observed30m = MarketClock.validObservation(quote,now,session,data.fetchedAt) ? quote.observed30m : null;
        const partial30m = MarketClock.validPartial(quote,now,session,data.fetchedAt) ? quote.partial30m : null;
        const historyReason = MarketClock.observationReason(quote,status,observed30m);
        if (reason) return {...quote, status, observed30m, partial30m, historyReason, estimate30m:null, scenarioReason:reason};
        return {...quote, status, observed30m, partial30m, historyReason};
    })};
}
module.exports = {createQuoteLoader, readQuote, quoteResponse, SYMBOLS};
