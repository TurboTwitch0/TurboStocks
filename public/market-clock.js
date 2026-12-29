/* Regular US equity sessions and published dates, shared by the browser and Express.
 * Times are exchange-local. Keep coverage explicit so an expired calendar fails closed. */
(function (root, factory) {
    "use strict";
    const clock = factory();
    if (typeof module === "object" && module.exports) module.exports = clock;
    else root.MarketClock = clock;
})(globalThis, function () {
    "use strict";
    const zone = "America/New_York";
    const minute = 60000;
    const sources = {
        nasdaq: "https://www.nasdaq.com/market-activity/stock-market-holiday-schedule",
        nyse: "https://www.nyse.com/trade/hours-calendars",
        halts: "https://www.nasdaqtrader.com/trader.aspx?id=TradeHalts",
        fed: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
        bls: "https://www.bls.gov/schedule/"
    };
    // Nasdaq 2026–27 and NYSE 2027–29 calendars, checked December 29, 2026.
    // July 4 in 2028 and 2029 follows the dated ICE release linked in MARKET-DATA.md.
    // Jan 1, 2028 falls on a Saturday with no Friday observance.
    const holidays = {
        2025: "01-01 01-09 01-20 02-17 04-18 05-26 06-19 07-04 09-01 11-27 12-25",
        2026: "01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 12-25",
        2027: "01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24",
        2028: "01-17 02-21 04-14 05-29 06-19 07-04 09-04 11-23 12-25",
        2029: "01-01 01-15 02-19 03-30 05-28 06-19 07-04 09-03 11-22 12-25"
    };
    const shortSessions = new Set([
        "2025-07-03", "2025-11-28", "2025-12-24", "2026-11-27", "2026-12-24",
        "2027-11-26", "2028-07-03", "2028-11-24",
        "2029-07-03", "2029-11-23", "2029-12-24"
    ]);
    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    });
    function local(ms) {
        const p = Object.fromEntries(formatter.formatToParts(ms).map(part => [part.type, part.value]));
        return { date: p.year + "-" + p.month + "-" + p.day, minutes: +p.hour * 60 + +p.minute };
    }
    // Exchange weekdays never contain a DST transition. Sunday events use times after 08:00 ET.
    function easternTime(date, minutes) {
        const noon = Date.parse(date + "T12:00:00Z");
        return noon + (minutes - local(noon).minutes) * minute;
    }
    function shift(date, days) {
        return new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
    }
    function dayType(date) {
        const year = holidays[date.slice(0, 4)];
        if (!year) return "unknown";
        const day = new Date(date + "T00:00:00Z").getUTCDay();
        if (day === 0 || day === 6) return "weekend";
        return year.split(" ").includes(date.slice(5)) ? "holiday" : "regular";
    }
    function tradingDay(date, step) {
        for (let i = 0; i < 10; i++, date = shift(date, step)) {
            const kind = dayType(date);
            if (kind === "regular") return date;
            if (kind === "unknown") return null;
        }
        return null;
    }
    function closingTime(date) {
        return easternTime(date, shortSessions.has(date) ? 780 : 960);
    }
    function session(now = Date.now()) {
        const {date} = local(now);
        const kind = dayType(date);
        const openAt = kind === "regular" ? easternTime(date, 570) : null;
        const closeAt = kind === "regular" ? closingTime(date) : null;
        const phase = kind !== "regular" ? kind : now < openAt ? "pre" : now >= closeAt ? "post" : "open";
        const next = phase === "pre" ? date : tradingDay(shift(date, 1), 1);
        const expectedDate = phase === "open" || phase === "post" ? date : tradingDay(shift(date, -1), -1);
        return {
            date, phase, isOpen: phase === "open", openAt, closeAt,
            earlyClose: shortSessions.has(date),
            expectedDate, lastCloseAt: expectedDate ? closingTime(expectedDate) : null,
            nextOpenAt: next && phase !== "unknown" ? easternTime(next, 570) : null
        };
    }

    function timestamp(value) {
        // A provider timestamp without a zone could parse in the reader's local time.
        if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
        const date = value.slice(0,10);
        const utcDate = new Date(date + "T00:00:00Z");
        if (!Number.isFinite(utcDate.getTime()) || utcDate.toISOString().slice(0,10) !== date) return NaN;
        return Date.parse(value);
    }

    // Supplemental reports can only restrict a scheduled session. Keep a
    // previously reported pause blocked until a fresh batch supersedes it.
    function tradingChecks(data,now,market) {
        if (!market.isOpen || !Array.isArray(data?.tradingChecks)) return [];
        return data.tradingChecks.map(check=>{
            const at = timestamp(check?.asOf);
            const valid = at >= now - 3*minute && at <= now &&
                ["open","scheduled","halted","closed"].includes(check?.market) &&
                Array.isArray(check?.halted) && Array.isArray(check?.recovering);
            return {via:check?.via, at, valid, market:check?.market,
                halted:Array.isArray(check?.halted) ? check.halted : [],
                recovering:Array.isArray(check?.recovering) ? check.recovering : []};
        });
    }
    function checkTrading(quote,checks) {
        const block = checks.some(check=>check.market === "closed") ? "market-closed" :
            checks.some(check=>check.market === "halted" || check.halted.includes(quote.symbol)) ? "halted" :
            checks.some(check=>!check.valid) ? "halt-check" :
            checks.some(check=>check.recovering.includes(quote.symbol)) ? "recovering" : null;
        return block || quote.tradingBlock ? {...quote,tradingBlock:block} : quote;
    }

    function quoteState(quote, now = Date.now(), market = session(now)) {
        const time = timestamp(quote.marketTime);
        if (!Number.isFinite(time)) return "unknown";
        if (time > now) return "future";
        if (market.phase === "unknown") return "unknown";
        if (!market.isOpen) {
            // Some feeds stamp the closing auction a few seconds after the bell.
            const offset = market.lastCloseAt === null ? Infinity : time - market.lastCloseAt;
            return offset >= -5 * minute && offset <= minute ? "historical" : "stale";
        }
        if (quote.tradingBlock === "halted" || quote.tradingBlock === "market-closed") return quote.tradingBlock;
        if (time < market.openAt) return "stale";
        const delay = Number.isFinite(quote.delayMinutes) && quote.delayMinutes > 0 ? quote.delayMinutes : 0;
        if (now - time > (delay + 5) * minute) return "stale";
        return delay ? "delayed" : "recent";
    }

    // A completed window may still be useful when forecasts are blocked.
    // Accept only this regular session, or the final minutes of the last
    // scheduled session while closed, including a short closing-auction grace.
    function observationPeriod(quote, now, market) {
        const state = quoteState(quote,now,market);
        if (quote.currency !== "USD" || !["recent","delayed","historical"].includes(state)) return null;
        const openAt = market.isOpen ? market.openAt : easternTime(market.expectedDate,570);
        if (timestamp(quote.marketTime) < openAt + 30 * minute) return null;
        const age = (5 + (state === "delayed" ? quote.delayMinutes : 0)) * minute;
        return {
            openAt, closeAt: market.lastCloseAt,
            earliest: market.isOpen ? now - age : market.lastCloseAt - 5 * minute,
            latest: market.isOpen ? now : Math.min(now,market.lastCloseAt + minute)
        };
    }
    function validObservation(quote, now, market, fetchedAt) {
        return validTrace(quote,quote.observed30m,now,market,fetchedAt,false);
    }
    function validPartial(quote,now,market,fetchedAt) {
        return !quote.observed30m && quote.historyReason === "gaps" &&
            validTrace(quote,quote.partial30m,now,market,fetchedAt,true);
    }
    function validTrace(quote,trace,now,market,fetchedAt,partial) {
        const values = trace?.changes;
        if (!Array.isArray(values) || values.length !== 31 || values[0] !== 0) return false;
        let missing = 0;
        for (let i = 1; i <= 30; i++) {
            if (values[i] === null) {
                missing++;
                if (i === 30 || missing > 15) return false;
                if (!partial && (i === 15 || i === 25 || values[i-1] === null || missing > 2)) return false;
            } else if (!Number.isFinite(values[i]) || values[i] <= -100) return false;
        }
        if (partial && !missing) return false;
        const start = timestamp(trace.startTime), end = timestamp(trace.endTime);
        const period = observationPeriod(quote,now,market);
        return !!period && start >= period.openAt && end >= period.earliest && end <= period.latest &&
            !(end > timestamp(fetchedAt)) && Math.floor(end / minute) - Math.floor(start / minute) === 30 &&
            Math.abs(timestamp(quote.marketTime) - end) <= 2 * minute;
    }

    // The reason for a missing chart can differ from the session or delay
    // rule that blocks forward-looking illustrations.
    function observationReason(quote,status,observed30m) {
        if (observed30m) return null;
        if (["stale","future","unknown","halted","market-closed"].includes(status)) return status;
        if (quote.observed30m) return "history-invalid";
        return typeof quote.historyReason === "string" ? quote.historyReason : "missing";
    }

    // Keep delay, quote time, bar time and exchange hours independent of HTTP cache age.
    function scenarioBlock(quote, now = Date.now(), market = session(now)) {
        if (market.phase === "unknown") return "calendar";
        if (!market.isOpen) return "closed";
        if (quote.tradingBlock) return quote.tradingBlock;
        if (market.closeAt - now < 30 * minute) return "near-close";
        const state = quoteState(quote, now, market);
        if (state !== "recent") return state;
        if (timestamp(quote.marketTime) - market.openAt < (quote.priceBasis === "minute-close" ? 31 : 30) * minute) return "opening";
        if (quote.currency !== "USD") return "currency";
        const bar = timestamp(quote.estimate30m?.lastBarTime);
        if (quote.estimate30m && (!Number.isFinite(bar) || bar < market.openAt || bar > now ||
            now - bar > 5 * minute || Math.abs(timestamp(quote.marketTime) - bar) > 2 * minute)) return "bars-stale";
        return null;
    }

    // Published agency and central-bank calendars, checked Dec 27, 2026.
    // Never project a recurrence or manufacture a time for a date-only meeting.
    const releases = [
        ["Employment Situation", 510, "Hiring and wage growth can shift rate expectations.",
            "2026-01-09 2026-02-11 2026-03-06 2026-04-03 2026-05-08 2026-06-05 2026-07-02 2026-08-07 2026-09-04 2026-10-02 2026-11-06 2026-12-04 " +
            "2027-01-08 2027-02-05 2027-03-05 2027-04-02 2027-05-07 2027-06-04 2027-07-02 2027-08-06 2027-09-03 2027-10-08 2027-11-05 2027-12-03"],
        ["Consumer Price Index", 510, "Compare changes in overall prices with inflation excluding food and energy.",
            "2026-01-13 2026-02-13 2026-03-11 2026-04-10 2026-05-12 2026-06-10 2026-07-14 2026-08-12 2026-09-11 2026-10-14 2026-11-10 2026-12-10 " +
            "2027-01-13 2027-02-11 2027-03-10 2027-04-13 2027-05-12 2027-06-10 2027-07-14 2027-08-11 2027-09-14 2027-10-14 2027-11-10 2027-12-10"],
        ["Job openings & labor turnover", 600, "Compare hiring with vacancies to gauge demand for workers.",
            "2026-01-07 2026-02-05 2026-03-13 2026-03-31 2026-05-05 2026-06-02 2026-06-30 2026-08-04 2026-09-01 2026-09-29 2026-11-03 2026-12-01 " +
            "2027-01-05 2027-02-02 2027-03-09 2027-03-30 2027-05-04 2027-06-02 2027-06-29 2027-08-03 2027-08-31 2027-10-05 2027-11-02 2027-12-01"],
        ["Advance economic indicators", 510, "Check the goods trade balance and wholesale and retail inventories. These preliminary figures can be revised.",
            "2026-12-28 2027-01-27 2027-02-26 2027-03-26 2027-04-28 2027-05-28 2027-06-28 2027-07-28 2027-08-27 2027-09-30 2027-10-27 2027-11-26 2027-12-27",
            "US Census Bureau", "https://www.census.gov/econ/indicators/release_schedule.html"],
        ["Texas manufacturing survey", 630, "Look at new orders and input costs. The survey covers Texas factories. Publication begins at the listed time.",
            "2026-12-28 2027-01-25 2027-02-22 2027-03-29 2027-04-26 2027-06-01 2027-06-28 2027-07-26 2027-08-30 2027-09-27 2027-10-25 2027-12-01 2027-12-29",
            "Dallas Fed", "https://www.dallasfed.org/research/surveys/tmos"],
        ["FOMC meeting begins", null, "Watch for changes in the Fed’s policy guidance. Meeting dates are tentative.",
            "2026-01-27 2026-03-17 2026-04-28 2026-06-16 2026-07-28 2026-09-15 2026-10-27 2026-12-08 " +
            "2027-01-26 2027-03-16 2027-04-27 2027-06-08 2027-07-27 2027-09-14 2027-10-26 2027-11-16 2028-01-25",
            "Federal Reserve", sources.fed]
    ];
    // Times are minutes from midnight Eastern. A null time is a date only.
    // List each company event once, so the recap and calendar use identical sources.
    const scheduled = [
        {
            date:"2026-12-30", minutes:840, name:"FOMC meeting minutes", source:"Federal Reserve",
            href:"https://www.federalreserve.gov/newsevents/2026-december.htm",
            note:"Look for how officials weighed inflation and employment at the December 8–9 meeting."
        },
        {
            symbol:"AVGO", date:"2026-12-31", minutes:null, name:"AVGO dividend payment", source:"Broadcom",
            href:"https://investors.broadcom.com/news-releases/news-release-details/broadcom-inc-announces-fourth-quarter-and-fiscal-year-2026",
            note:"The $0.72 dividend goes to holders of record on December 21. The payment date comes later."
        },
        {
            symbol:"AMD", date:"2027-01-05", minutes:780, name:"AMD at CES", source:"AMD",
            href:"https://www.amd.com/en/corporate/events/ces.html",
            note:"Listen for product availability dates and check which claims have independent benchmarks."
        },
        {
            symbol:"NVDA", date:"2027-01-06", minutes:690, name:"NVDA investor Q&A", source:"NVIDIA",
            href:"https://investor.nvidia.com/events-and-presentations/events-and-presentations/event-details/default.aspx",
            note:"Compare management’s comments on demand and supply with its latest results."
        },
        {
            symbol:"NFLX", date:"2027-01-21", minutes:1005, name:"NFLX earnings interview", source:"Netflix",
            href:"https://ir.netflix.net/investor-news-and-events/financial-releases/press-release-details/2026/Netflix-to-Announce-Fourth-Quarter-2026-Financial-Results/default.aspx",
            note:"Compare the outlook with reported revenue growth and operating margins."
        },
        ...["2027-01-14","2027-04-13","2027-07-13","2027-10-12","2028-01-13"].map(date=>({
            symbol:"JPM", date, minutes:510, name:"JPM earnings call", source:"JPMorganChase",
            href:"https://www.jpmorganchase.com/ir/news/2026/" + (date === "2027-01-14" ?
                "jpmc-to-host-fourth-quarter-and-full-year-2026-earnings-call" : "jpmc-updates-2027-earnings-release-date-info"),
            note:"Compare lending income and credit losses with the prior quarter."
        }))
    ].map(({minutes,...event})=>({...event,time:minutes === null ? null : easternTime(event.date,minutes)}))
        .sort((a,b)=>a.date.localeCompare(b.date) || a.time-b.time);

    function nextEvents(now) {
        const today = local(now).date, end = shift(today,90);
        const seen = new Set(), events = [];
        for (const event of scheduled) {
            if (event.date > end || (event.time === null ? event.date <= today : event.time <= now)) continue;
            if (event.symbol && seen.has(event.symbol)) continue;
            if (event.symbol) seen.add(event.symbol);
            events.push(event);
        }
        return events;
    }
    function companyEvent(symbol, now = Date.now()) {
        return symbol ? nextEvents(now).find(event=>event.symbol === symbol) || null : null;
    }
    function upcoming(now = Date.now(), count = 3) {
        const today = local(now).date;
        const events = nextEvents(now);
        for (const [name, minutes, note, dates, source="BLS", url] of releases) {
            for (const date of dates.split(" ")) {
                if (date < today || (minutes === null && date === today)) continue;
                const time = minutes === null ? null : easternTime(date, minutes);
                if (time !== null && time <= now) continue;
                events.push({date, time, name, note, source,
                    href: url || sources.bls + date.slice(0, 4) + "/home.htm"});
                break;
            }
        }
        return events.filter(event => event.date <= shift(today, 90)).sort((a,b) => a.date.localeCompare(b.date) || a.time - b.time).slice(0, count);
    }
    // RFC 5545. Fold at 75 UTF-8 octets without splitting a code point.
    // Only the published calendar can supply entries, never quote or user data.
    function calendarFile(now = Date.now(), symbol = "", date = "") {
        const events = upcoming(now,Infinity).filter(event =>
            !symbol || (event.symbol === symbol && event.date === date));
        if (!events.length) return "";
        const utc = ms => new Date(ms).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
        const text = value => value.replace(/([\\,;])/g,"\\$1").replace(/\r\n?|\n/g,"\\n");
        const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Turbo Stocks//Market dates//EN","CALSCALE:GREGORIAN"];
        for (const event of events) {
            const id = event.name.toLowerCase().replace(/[^a-z0-9]+/g,"-");
            const start = event.time === null ? "DTSTART;VALUE=DATE:" + event.date.replaceAll("-","") :
                "DTSTART:" + utc(event.time);
            lines.push("BEGIN:VEVENT","UID:" + event.date + "-" + id + "@turbostocks.vercel.app",
                "DTSTAMP:" + utc(now),start,"SUMMARY:" + text(event.name),"TRANSP:TRANSPARENT",
                "DESCRIPTION:" + text(event.note + "\nConfirm with " + event.source + " before relying on this date.\n" + event.href),
                "URL:" + event.href,"END:VEVENT");
        }
        lines.push("END:VCALENDAR");
        const encoder = new TextEncoder();
        return lines.map(line=>{
            let result = "", length = 0;
            for (const point of line) {
                const size = encoder.encode(point).length;
                if (length + size > 75) {
                    result += "\r\n ";
                    length = 1;
                }
                result += point;
                length += size;
            }
            return result;
        }).join("\r\n") + "\r\n";
    }
    return {zone, sources, timestamp, session, tradingChecks, checkTrading, quoteState, observationPeriod, validObservation, validPartial, observationReason, scenarioBlock, upcoming, companyEvent, calendarFile, easternTime, local};
});
