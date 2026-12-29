/* Pure view models. The browser rechecks quote and scenario age while an update is open. */
(function (root, factory) {
    "use strict";
    if (typeof module === "object" && module.exports) module.exports = factory(require("./market-clock"));
    else root.MarketContext = factory(root.MarketClock);
})(globalThis, function (clock) {
    "use strict";
    // Issuer page, title match and SEC Central Index Key. Identifiers
    // checked against www.sec.gov/files/company_tickers.json on Dec 28, 2026.
    const companies = {
        AAPL: ["investor.apple.com", /\bApple\b/i, 320193],
        MSFT: ["www.microsoft.com/en-us/investor", /\bMicrosoft\b/i, 789019],
        NVDA: ["investor.nvidia.com", /\bNvidia\b/i, 1045810],
        AMD: ["ir.amd.com", /\bAdvanced Micro Devices\b/i, 2488],
        TSLA: ["ir.tesla.com", /\bTesla\b/i, 1318605],
        AMZN: ["ir.aboutamazon.com", /\bAmazon\b/i, 1018724],
        GOOGL: ["abc.xyz/investor/", /\b(?:Alphabet|Google|GOOG)\b/i, 1652044],
        META: ["investor.atmeta.com", /\b(?:Meta|meta [pP]latforms)\b/, 1326801],
        NFLX: ["ir.netflix.net", /\bNetflix\b/i, 1065280],
        AVGO: ["investors.broadcom.com", /\bBroadcom\b/i, 1730168],
        PLTR: ["investors.palantir.com", /\bPalantir\b/i, 1321655],
        JPM: ["www.jpmorganchase.com/ir", /\bJ\.?\s?P\.?\s?Morgan(?:\s?Chase)?\b/i, 19617]
    };
    const text = (value, fallback = "") => typeof value === "string" && value.trim() ? value.trim() : fallback;
    const validPrice = value => Number.isFinite(value) && value > 0;
    function link(value) {
        try {
            const url = new URL(value);
            if (typeof value === "string" && url.protocol === "https:" && !url.username && !url.password) return url.href;
        } catch {}
        return "";
    }
    function issuer(symbol) {
        return Object.hasOwn(companies, symbol) ? "https://" + companies[symbol][0] : "";
    }
    function filings(symbol) {
        return Object.hasOwn(companies,symbol) ? "https://www.sec.gov/edgar/browse/?CIK=" + companies[symbol][2] : "";
    }
    // Price directories can have a fresh timestamp even on a weekend.
    // A price lookup page is not a reported development.
    function directory(title) {
        return /\b(?:stock|share) (?:price|quote)(?:$| and data$| today\s*\||\s*[:,–-]\s*(?:quotes?|news|charts?|pre[- ]?market|history|live)\b)/i.test(title)
            || /^(?:S&P 500|Dow Jones|Nasdaq Composite) (?:index|price chart|futures price on .*)$/i.test(title)
            || /\([A-Z.]+\)\s+(?:technical analysis|earnings dates?(?:, .*)?|price history|analyst ratings)$/i.test(title);
    }
    // These patterns guide selection and the reading prompt, never a claim
    // about the content of a story or the cause of a price change.
    const commentary = /\?|\b(?:opinion|outlook for|predictions?|rumou?rs?|leveraged|stock forecast|(?:analyst|price) targets?|could|might|may|stocks? to buy|buy now|should|what went wrong|gone wrong|time to buy|time to sell|what to expect)\b/i;
    const development = /\b(?:announc(?:es|ed)|reports?|files?|filed|quarterly results|posts?|beats?|misses|launch(?:es|ed)|unveils?|signs?|agrees?|wins?|settles?|releases?|approves?|authori[sz]es?|raises guidance|cuts guidance|declares?)\b/i;
    function pickReport(items) {
        // Prefer a concrete update within a day of the newest headline in
        // this group. Do not surface an older filing over every later story.
        const recent = items.filter(item=>items[0].time - item.time <= 86400000 && !commentary.test(item.title));
        return recent.find(item=>development.test(item.title)) || recent[0] || items[0];
    }
    function readingPrompt(title) {
        if (/\b(?:merger|acquisitions?|takeover|deal|bid|buyout)\b/i.test(title))
            return "Check whether terms are proposed, signed or completed and which approvals are still needed.";
        if (/\b(?:quarterly results|earnings|profit|revenue|guidance|EPS)\b/i.test(title))
            return "Check the reporting period and separate reported results from management’s guidance and analyst estimates.";
        if (/\b(?:lawsuit|ruling|antitrust|investigation|probe|charges?|settlement)\b/i.test(title))
            return "Distinguish allegations from a ruling or settlement. Check the filing date and any appeal.";
        if (commentary.test(title))
            return "Check which claims describe events and which express an opinion or expectation.";
        return "";
    }
    function datedReports(data, symbol, now) {
        if (!Array.isArray(data?.articles) || (symbol && !Object.hasOwn(companies, symbol))) return [];
        const seen = new Set();
        const result = [];
        for (const article of data.articles) {
            const url = link(article?.link);
            const publisher = text(article?.publisher);
            let title = text(article?.title);
            if (publisher && title.endsWith(" - " + publisher)) title = title.slice(0,-publisher.length-3).trim();
            const publishedAt = text(article?.publishedAt);
            const time = clock.timestamp(publishedAt);
            const key = title.toLowerCase().replace(/\./g,"").replace(/\s+/g," ");
            if (!title || directory(title) || !url || seen.has(url) || seen.has(key) || !Number.isFinite(time) ||
                time > now || now - time > 5 * 86400000) continue;
            if (symbol && !new RegExp("\\b" + symbol + "\\b").test(title) && !companies[symbol][1].test(title)) continue;
            // An analyst at JPMorgan covering a different stock isn't in
            // itself a development at the bank.
            if (symbol === "JPM" && !/\bJPM\b/.test(title) &&
                /\bJ\.?\s?P\.?\s?Morgan(?:\s?Chase)? (?:analysts?|rates|lifts|raises|trims|lowers|cuts|upgrades?|downgrades?|reiterates?|maintains?)\b/i.test(title) &&
                /\b(?:ratings?|targets?|shares?|overweight|underweight|neutral|buy|sell|outperform|estimates?)\b/i.test(title)) continue;
            seen.add(url);
            seen.add(key);
            result.push({title, publisher, link:url, publishedAt, time});
        }
        return result.sort((a,b) => b.time - a.time);
    }
    function marketHeadlines(data, now = Date.now()) {
        const items = datedReports(data,"",now);
        const broad = items.filter(item=>/\b(?:U\.?S\.? stocks?|stock market (?:today|this week|week ahead)|Wall St(?:reet)? week ahead|stock futures|Nasdaq Composite|Dow Jones Industrial Average)\b/i.test(item.title));
        const {expectedDate,lastCloseAt} = clock.session(now);
        const selected = new Set(), publishers = new Set();
        function addFrom(list, limit, diversify = true) {
            for (const item of list) {
                if (selected.size >= limit) break;
                const source = item.publisher.toLowerCase() || new URL(item.link).hostname;
                if (diversify && publishers.has(source)) continue;
                selected.add(item);
                publishers.add(source);
            }
        }
        // Reserve space for the current or last session, including closing
        // recaps. Fill with recent broad coverage from distinct publishers.
        if (expectedDate) {
            const open = clock.easternTime(expectedDate,570);
            addFrom(broad.filter(item=>item.time >= open && item.time <= lastCloseAt + 3*3600000),2);
        }
        addFrom(broad,5);
        addFrom(items,5);
        addFrom(items,5,false);
        return [...selected].sort((a,b)=>b.time-a.time);
    }
    function articles(data, symbol = "", now = Date.now()) {
        const result = datedReports(data,symbol,now);
        const latest = result.slice(0,5);
        if (symbol && result.length > latest.length) {
            // Preserve the three newest stories and up to two reports that
            // could otherwise be buried under weekend speculation. Keep the
            // entire list in publication order, including in the News view.
            const {expectedDate, lastCloseAt} = clock.session(now);
            if (expectedDate) {
                const open = clock.easternTime(expectedDate,570);
                const chosen = new Set(result.slice(0,3));
                const during = pickReport(result.filter(item => item.time >= open && item.time <= lastCloseAt));
                const other = pickReport(result.filter(item => item.time < open || item.time > lastCloseAt));
                if (during) chosen.add(during);
                if (other) chosen.add(other);
                for (const article of latest) if (chosen.size < 5) chosen.add(article);
                return [...chosen].sort((a,b)=>b.time-a.time);
            }
        }
        return latest;
    }

    function recapReports(data, quote, now = Date.now()) {
        const print = clock.timestamp(quote.marketTime);
        if (!Number.isFinite(print)) return [];
        const relevant = articles(data,quote.symbol,now);
        if (!relevant.length) return [];
        const open = clock.easternTime(clock.local(print).date,570);
        const during = pickReport(relevant.filter(item=>item.time >= open && item.time <= print));
        const later = pickReport(relevant.filter(item=>item.time > print));
        // A timestamp alone says nothing about causation. Keep overnight
        // company announcements visible through the opening session. After
        // the close prioritize a session report and a later update.
        const selected = [during,later].filter(Boolean);
        if (!later || !during) {
            const priorClose = clock.session(open-1).lastCloseAt;
            const overnight = pickReport(relevant.filter(item=>priorClose && item.time >= priorClose && item.time < open));
            if (overnight && development.test(overnight.title) && !commentary.test(overnight.title)) selected.unshift(overnight);
        }
        if (!selected.length) selected.push(pickReport(relevant));
        return selected.map(article=>({article, timing:article.time > print ? "after" :
            article.time < open ? "before" : "during"}));
    }

    // Match the currency formatter's decimal rounding even for sub-cent trades.
    // Subtract the two displayed prices. Percentage calculations retain full precision.
    const cents = new Intl.NumberFormat("en-US",{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:2});
    function dollarDifference(end, start) {
        return Number((Number(cents.format(end)) - Number(cents.format(start))).toFixed(2));
    }
    function earlierReview(quote) {
        const rows = quote.estimate30m?.review;
        const cutoff = Math.min(clock.timestamp(quote.marketTime),clock.timestamp(quote.estimate30m?.lastBarTime));
        if (!Number.isFinite(cutoff) || !Array.isArray(rows) || rows.length < 1 || rows.length > 3) return null;
        const session = clock.session(cutoff);
        if (!session.isOpen) return null;
        let earliest = session.openAt + 1800000;
        const windows = [];
        let error = 0, flat = 0;
        for (const item of rows) {
            const start = clock.timestamp(item?.startTime), end = clock.timestamp(item?.endTime);
            if (!Number.isFinite(start) || start % 60000 || start < earliest || end - start !== 1800000 ||
                end > cutoff - 60000 || !Number.isFinite(item.base) || !Number.isFinite(item.actual) ||
                item.base <= -100 || item.actual <= -100) return null;
            windows.push({start,end,base:item.base,actual:item.actual});
            error += Math.abs(item.base - item.actual);
            flat += Math.abs(item.actual);
            earliest = end;
        }
        return Number.isFinite(error + flat) ? {windows,meanError:error / rows.length, flatError:flat / rows.length} : null;
    }
    function validEstimate(estimate, quote) {
        const {price,observed30m} = quote;
        if (estimate?.horizonMinutes !== 30 || estimate.observedMinutes !== 30 ||
            !Number.isInteger(estimate.sampleBars) || estimate.sampleBars < 29 || estimate.sampleBars > 31 ||
            !Number.isInteger(estimate.directionalAgreement) || estimate.directionalAgreement < 0 || estimate.directionalAgreement > 3 ||
            !Array.isArray(estimate.windowChanges) || estimate.windowChanges.length !== 3 ||
            !estimate.windowChanges.every(Number.isFinite) || !validPrice(estimate.volatilityPercent) ||
            !validPrice(estimate.recentLow) || !validPrice(estimate.recentHigh) || !validPrice(estimate.lastClose) ||
            estimate.lastClose < estimate.recentLow || estimate.lastClose > estimate.recentHigh ||
            ![.2,.1,.04].includes(estimate.shrink)) return false;
        // A fresh estimate must be supported by the same observed series a
        // reader can inspect. A partial API response must not pair two windows.
        if (!observed30m || observed30m.endTime !== estimate.lastBarTime ||
            observed30m.changes.filter(Number.isFinite).length !== estimate.sampleBars ||
            estimate.shrink !== [.04,.04,.1,.2][estimate.directionalAgreement] ||
            estimate.move - estimate.low < .01 || estimate.high - estimate.move < .01) return false;
        const normalized = observed30m.changes;
        for (const [i,slot] of [25,15,0].entries()) {
            const factor = 1 + estimate.windowChanges[i] / 100;
            // Both normalized percentages are rounded to five places.
            if (!validPrice(factor) || Math.abs((100 + normalized[slot]) * factor - (100 + normalized[30])) >
                .0000051 * (1 + factor)) return false;
        }
        if (Math.abs(price - estimate.lastClose) > .0100001 && (quote.marketTime === estimate.lastBarTime ||
            Math.abs(Math.log(price/estimate.lastClose)) * 100 > estimate.volatilityPercent)) return false;
        return estimate.low < 0 && estimate.high > 0 && estimate.low < estimate.move && estimate.move < estimate.high &&
            ["low","move","high"].every(key => validPrice(price + estimate[key]) && Number.isFinite(estimate[key]) &&
                Number.isFinite(estimate[key+"Percent"]) && Math.abs(estimate[key]/price*100 - estimate[key+"Percent"]) < .0001);
    }

    // Index levels are in points. They are never added to the tracked
    // stock universe, watchlist, paper valuations or breadth denominator.
    const indexNames = Object.freeze({
        "^GSPC":"S&P 500", "^IXIC":"Nasdaq Composite", "^DJI":"Dow Jones Industrial Average"
    });
    function indexLevels(data, now = Date.now()) {
        const session = clock.session(now);
        const found = new Map();
        const fetched = clock.timestamp(data?.fetchedAt);
        for (const record of Array.isArray(data?.indices) ? data.indices : []) {
            const time = clock.timestamp(record?.marketTime);
            if (typeof record?.symbol !== "string" || !Object.hasOwn(indexNames, record.symbol) ||
                !validPrice(record.level) || !validPrice(record.previousLevel) ||
                !Number.isFinite(time) || time > now || time > fetched) continue;
            const prior = found.get(record.symbol);
            if (prior && clock.timestamp(prior.marketTime) >= time) continue;
            const points = record.level - record.previousLevel;
            const change = points / record.previousLevel * 100;
            if (!Number.isFinite(change)) continue;
            const index = {symbol:record.symbol, name:indexNames[record.symbol],
                level:record.level, previousLevel:record.previousLevel, points, change,
                marketTime:record.marketTime, delayMinutes:Number.isFinite(record.delayMinutes) &&
                    record.delayMinutes >= 0 && record.delayMinutes <= 1440 ? record.delayMinutes : null};
            // Index vendors can stamp a published level well after the bell.
            // Identify this explicitly and never treat it as a stock trade.
            index.afterClose = !session.isOpen && !!session.lastCloseAt && time > session.lastCloseAt &&
                clock.local(time).date === session.expectedDate;
            index.status = index.afterClose ? "historical" : clock.quoteState(index,now,session);
            found.set(index.symbol,index);
        }
        return Object.keys(indexNames).map(symbol=>found.get(symbol)).filter(Boolean);
    }

    function snapshot(data, now = Date.now(), symbols = null) {
        // An empty watchlist is a real empty selection. It must never fall
        // through to a market-wide snapshot or practice prices.
        const scope = Array.isArray(symbols) ?
            new Set(symbols.filter(symbol=>typeof symbol === "string" && Object.hasOwn(companies,symbol))) : null;
        const session = clock.session(now);
        const bySymbol = new Map();
        const received = clock.timestamp(data?.fetchedAt);
        const checks = clock.tradingChecks(data,now,session);
        for (const raw of Array.isArray(data?.quotes) ? data.quotes : []) {
            if (typeof raw?.symbol !== "string" || !Object.hasOwn(companies,raw.symbol) ||
                (scope && !scope.has(raw.symbol)) ||
                !validPrice(raw.price) || !validPrice(raw.previousPrice) || raw.currency !== "USD") continue;
            const priceChange = raw.price - raw.previousPrice;
            const change = priceChange / raw.previousPrice * 100;
            if (!Number.isFinite(change)) continue;
            const marketTime = Number.isFinite(clock.timestamp(raw.marketTime)) ? raw.marketTime : "";
            if (raw.status === "future" || raw.scenarioReason === "future" || Date.parse(marketTime) > received) continue;
            const previous = bySymbol.get(raw.symbol);
            if (previous && !(Date.parse(marketTime) > (Date.parse(previous.marketTime) || 0))) continue;
            const quote = {...clock.checkTrading(raw,checks), priceChange, change, marketTime, name:text(raw.name,raw.symbol),
                delayMinutes:Number.isFinite(raw.delayMinutes) && raw.delayMinutes >= 0 && raw.delayMinutes <= 1440 ? raw.delayMinutes : null};
            quote.status = clock.quoteState(quote,now,session);
            if (quote.status === "future") continue;
            if (!clock.validObservation(quote,now,session,data?.fetchedAt)) quote.observed30m = null;
            if (!clock.validPartial(raw,now,session,data?.fetchedAt)) quote.partial30m = null;
            quote.historyReason = clock.observationReason(raw,quote.status,quote.observed30m);
            const block = clock.scenarioBlock(quote,now,session);
            if (block || !validEstimate(raw.estimate30m, quote)) {
                quote.estimate30m = null;
                quote.scenarioReason = block || (raw.estimate30m ? "history-invalid" : text(raw.scenarioReason,"missing"));
            }
            bySymbol.set(quote.symbol,quote);
        }
        const all = Array.from(bySymbol.values());
        // Never rank a stale or undated print next to an in-session or last-close quote.
        const excluded = all.filter(q => !["recent","delayed","historical"].includes(q.status));
        const ranked = all.filter(q => !excluded.includes(q)).sort((a,b) => b.change - a.change || a.symbol.localeCompare(b.symbol));
        const up = ranked.filter(q => q.change > 0);
        const down = ranked.filter(q => q.change < 0).reverse();
        const flat = ranked.length - up.length - down.length;
        const times = ranked.map(q=>Date.parse(q.marketTime));
        const mid = Math.floor(ranked.length/2);
        const median = !ranked.length ? null : ranked.length % 2 ? ranked[mid].change :
            ranked[mid-1].change / 2 + ranked[mid].change / 2;
        return {
            session, checks, all, ranked, excluded, median, flat, up:up.length, down:down.length,
            gainers:up.slice(0,3), losers:down.slice(0,3),
            firstTime:times.length ? Math.min(...times) : null,
            lastTime:times.length ? Math.max(...times) : null,
            watchOnly:!!scope,
            expected:scope ? scope.size : Number.isInteger(data?.expectedSymbols) && data.expectedSymbols > 0 && data.expectedSymbols >= all.length ?
                data.expectedSymbols : Object.keys(companies).length,
            source:text(data?.source, "Quote provider not identified"), sourceUrl:link(data?.sourceUrl),
            fetchedAt:text(data?.fetchedAt), cached:data?.cached === true
        };
    }
    function alignedWindow(quote) {
        // Compare directions only when the day and minute readings end in
        // the same minute. The chart itself can end up to two minutes away.
        const end = timestampMinute(quote.observed30m?.endTime);
        return end === timestampMinute(quote.marketTime);
    }
    function timestampMinute(stamp) {
        return Math.floor(clock.timestamp(stamp) / 60000);
    }
    function oppositeMove(quote) {
        return alignedWindow(quote) && quote.change * quote.observed30m.changes[30] < 0;
    }
    function intradayBreadth(view) {
        const sample = view.ranked.filter(alignedWindow);
        if (sample.length < 3) return null;
        const end = timestampMinute(sample[0].observed30m.endTime);
        if (sample.some(q=>q.delayMinutes !== sample[0].delayMinutes ||
            timestampMinute(q.observed30m.endTime) !== end)) return null;
        function count(read) {
            const changes = sample.map(read);
            const up = changes.filter(value=>value>0).length;
            const down = changes.filter(value=>value<0).length;
            return {up,down,flat:changes.length-up-down};
        }
        const halfHour = q=>q.observed30m.changes[30];
        return {
            end:end*60000, size:sample.length, day:count(q=>q.change), recent:count(halfHour),
            opposite:sample.filter(oppositeMove).sort((a,b)=>Math.abs(halfHour(b))-Math.abs(halfHour(a)))
        };
    }
    function trendOrder(view,order) {
        const bySymbol = (a,b) => a.symbol.localeCompare(b.symbol);
        const value = quote => order === "half-up" || order === "half-down" ?
            quote.observed30m?.changes[30] : quote.change;
        const factor = order === "day-down" || order === "half-down" ? 1 : -1;
        const rows = [...view.ranked].sort((a,b)=>{
            if (order === "symbol") return bySymbol(a,b);
            const av = value(a), bv = value(b);
            if (!Number.isFinite(av) || !Number.isFinite(bv)) {
                return Number(Number.isFinite(bv)) - Number(Number.isFinite(av)) || bySymbol(a,b);
            }
            return factor * (av - bv) || bySymbol(a,b);
        });
        // Excluded prints are never ranked against comparable quotes.
        return rows.concat([...view.excluded].sort(bySymbol));
    }
    // One x position per exchange minute. Reverse y for SVG and preserve
    // whitespace at both extremes. Separate runs leave missing minutes blank.
    function traceGeometry(changes, amplitude = 0) {
        const values = changes.filter(Number.isFinite);
        const low = Math.min(...values), high = Math.max(...values);
        const scale = value => amplitude > 0 ? Number((50 - value/amplitude*44).toFixed(2)) :
            high === low ? 50 : Number((6 + (high-value)/(high-low)*88).toFixed(2));
        const heights = changes.map(value=>Number.isFinite(value) ? scale(value) : null);
        const runs = [];
        for (let i = 0; i < heights.length; i++) {
            if (heights[i] === null) continue;
            if (!i || heights[i-1] === null) runs.push({start:i*10,line:"M" + i*10 + " " + heights[i]});
            const run = runs[runs.length-1];
            run.line += "L" + i*10 + " " + heights[i];
            run.end = i*10;
        }
        return {low,high,heights,runs,baseline:scale(0)};
    }
    function relativeChange(quote, view) {
        // Avoid precise comparisons across long gaps or different feed delays.
        if (view.ranked.length < 3 || view.lastTime - view.firstTime > 300000 ||
            view.ranked.some(q=>q.delayMinutes !== quote.delayMinutes)) return null;
        return quote.change - view.median;
    }
    // The calendar supplies scheduled times only. Never infer the moment
    // information became public, a result, or a price reaction from a date.
    function eventsDuringObservation(quote) {
        const trace = quote.observed30m || quote.partial30m;
        const start = clock.timestamp(trace?.startTime);
        const end = Math.min(clock.timestamp(trace?.endTime),clock.timestamp(quote.marketTime));
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || end-start >= 31*60000) return [];
        return clock.upcoming(start-1,Infinity).filter(event=>event.time !== null &&
            event.time <= end && (!event.symbol || event.symbol === quote.symbol)).map(event=>({
            ...event, minute: Math.floor(event.time/60000) - Math.floor(start/60000)
        }));
    }
    function eventsDuringOutlook(quote) {
        const start = clock.timestamp(quote.marketTime);
        if (!Number.isFinite(start) || quote.estimate30m?.horizonMinutes !== 30) return [];
        return clock.upcoming(start,Infinity).filter(event=>event.time !== null &&
            event.time <= start + 30*60000 && (!event.symbol || event.symbol === quote.symbol));
    }
    return {dollarDifference, earlierReview, indexNames, indexLevels, articles, marketHeadlines, recapReports, readingPrompt, snapshot, issuer, filings, link, traceGeometry, trendOrder, intradayBreadth, oppositeMove, relativeChange, eventsDuringObservation, eventsDuringOutlook};
});
