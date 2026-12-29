"use strict";

// Quotes, news and the calendar are independent. No market data is written to the
// paper account, browser backups, or the offline cache.
const MarketDesk = (() => {
    const clock = window.MarketClock;
    const context = window.MarketContext;
    const dateFormat = options => new Intl.DateTimeFormat("en-US", {timeZone:clock.zone, ...options});
    const day = dateFormat({weekday:"long", month:"long", day:"numeric", year:"numeric"});
    const shortDay = dateFormat({month:"short", day:"numeric", year:"numeric"});
    const dateTime = dateFormat({month:"short", day:"numeric", year:"numeric", hour:"numeric", minute:"2-digit", timeZoneName:"short"});
    const time = dateFormat({hour:"numeric",minute:"2-digit",timeZoneName:"short"});
    const eventDay = dateFormat({weekday:"short", month:"short", day:"numeric"});
    const quoteLabels = {recent:"Recent", delayed:"Delayed", historical:"Historical", halted:"Halt reported", "market-closed":"Closure reported", stale:"Stale", unknown:"Time unverified"};
    const reasons = {
        closed:"The regular session is closed.",
        halted:"A trading halt was reported. Check the exchange for a resumption.",
        "market-closed":"The quote provider reported an unscheduled market closure.",
        "halt-check":"The trading status check is missing or out of date. Refresh before considering a scenario.",
        recovering:"A reported trading resumption falls inside the 30-minute window. Wait for a full window of uninterrupted prices.",
        calendar:"The exchange calendar does not cover this date. Verify hours at the exchange.",
        "near-close":"Fewer than 30 minutes remain before the closing bell.",
        opening:"This quote is from the first 30 minutes of regular trading.",
        delayed:"The provider reports a delayed feed. The outlook requires current prices.",
        stale:"The quote is too old for a current outlook.",
        unknown:"The provider did not supply a usable quote time.",
        future:"The quote time is ahead of the current clock.",
        "bars-stale":"The bars are older than five minutes or more than two minutes from the quote.",
        missing:"The provider did not return usable minute prices for this session.",
        gaps:"The minute series has gaps or fewer than 30 minutes of history.",
        order:"The feed contains duplicate, future or out-of-order observations.",
        interval:"The provider’s data is not a one-minute series.",
        variation:"The recent price variation does not support a meaningful range.",
        "history-invalid":"The minute series has expired or failed consistency checks.",
        "range-mismatch":"The prices disagree with the provider’s day range.",
        "price-mismatch":"The quote and minute price disagree at the same timestamp.",
        "price-gap":"The gap between the quote and latest minute price exceeds the recent 30-minute volatility scale. Wait for the series to catch up.",
        "session-mismatch":"The provider’s trading hours differ from the exchange calendar."
    };

    // A clock tick must not replace a focused link or collapse an open disclosure.
    const rendered = new WeakMap();
    function renderOnce(element, html) {
        const previous = rendered.get(element);
        if (previous?.html === html && previous.first === element.firstChild) return;
        const focus = document.activeElement;
        const url = element.contains(focus) ? focus.href : "";
        const open = element.querySelector("details[open]");
        const restoreSummary = open && focus === open.querySelector("summary");
        element.innerHTML = html;
        const replacementDetails = open && element.querySelector("details");
        if (replacementDetails) {
            replacementDetails.open = true;
            if (restoreSummary) replacementDetails.querySelector("summary")?.focus({preventScroll:true});
        }
        rendered.set(element,{html,first:element.firstChild});
        if (url) {
            const replacement = [...element.querySelectorAll("a")].find(link=>link.href === url);
            if (replacement) replacement.focus({preventScroll:true});
            else {
                // A dated item can expire while its source link has focus.
                const region = element.closest("#moverDetail") || element.closest("section")?.querySelector("h3[tabindex],button");
                region?.focus();
            }
        }
    }
    function stamp(value) {
        const ms = typeof value === "number" ? value : clock.timestamp(value);
        return Number.isFinite(ms) ? dateTime.format(ms) : "Time unavailable";
    }
    function label(session) {
        return ({open:"US market open", post:"US market closed", pre:"US market closed", holiday:"US market closed",
            weekend:"US market closed", unknown:"US hours unverified"})[session.phase];
    }
    function schedule(session) {
        if (session.phase === "unknown") return "Check the exchange calendar for regular trading hours.";
        if (session.isOpen) return "Regular trading " + (session.earlyClose ? "closes early at " : "ends at ") + time.format(session.closeAt) + ".";
        const next = session.nextOpenAt;
        return (session.phase === "holiday" ? "Exchange holiday. " : "") +
            (next ? "Next open " + eventDay.format(next) + " at " + time.format(next) + "." : "Check the exchange for the next session.");
    }
    function reportedPause(checks) {
        if (checks.some(check=>check.market === "closed")) return "Market closure reported";
        if (checks.some(check=>check.market === "halted")) return "Market halt reported";
        return "";
    }
    function trendHours(session,checks = []) {
        if (reportedPause(checks)) return reportedPause(checks) + " · Check exchange notices";
        const hours = !session.isOpen ? schedule(session) : (session.earlyClose ? "Early close " : "Closes ") + time.format(session.closeAt);
        return label(session) + " · " + hours;
    }
    function state(element, session, checks = []) {
        const pause = reportedPause(checks);
        element.textContent = pause || label(session);
        element.dataset.phase = pause ? "halted" : session.phase;
    }
    function renderHomeSession(session) {
        const checks = clock.tradingChecks(reference,Date.now(),session);
        state($("homeSession"),session,checks);
        $("homeDate").textContent = day.format(Date.now());
        $("homeSessionNote").textContent = reportedPause(checks) ?
            "Open the update for the source and check the exchange for changes." :
            schedule(session) + " Review market breadth, movers and upcoming events.";
    }
    function delay(quote) {
        if (quote.priceBasis === "minute-close") {
            return "1-min close · " + (quote.delayMinutes === 0 ? "no configured delay" :
                quote.delayMinutes === 15 ? "15 min delay" : "delay unknown");
        }
        if (quote.delayMinutes === null) return "delay unknown";
        return quote.delayMinutes === 0 ? "provider reports no delay" : quote.delayMinutes + " min delay";
    }
    function signed(value, percent = false) {
        const magnitude = Math.abs(value);
        const sign = value < 0 ? "−" : value > 0 ? "+" : "";
        if (magnitude > 0 && magnitude < .005) return sign + (percent ? "under 0.01%" : "under $0.01");
        return sign + (percent ? magnitude.toFixed(2) + "%" : money(magnitude));
    }
    const tone = value => value > 0 ? "positive" : value < 0 ? "negative" : "";
    function sourceLink(url, title, cls = "") {
        const safe = context.link(url);
        return safe ? `<a class="${cls}" href="${escapeHTML(safe)}" target="_blank" rel="noopener noreferrer">${escapeHTML(title)}${cls ? "" : "&nbsp;"}${icon("external")}</a>` : escapeHTML(title);
    }
    function primarySources(symbol) {
        return context.issuer(symbol) ? `<div class="primary-sources">
            ${sourceLink(context.issuer(symbol),symbol + " investor relations")}
            ${sourceLink(context.filings(symbol),symbol + " SEC filings")}</div>` : "";
    }
    function quoteUrl(view, symbol) {
        return symbol && view.sourceUrl === "https://finance.yahoo.com/" ? view.sourceUrl + "quote/" + symbol + "/" : view.sourceUrl;
    }
    function quoteSource(view, symbol) {
        return sourceLink(quoteUrl(view,symbol), view.source);
    }
    function calendarAction(event) {
        const label = event ? "Download " + event.symbol + " date" : "Download all dates";
        return `<div class="calendar-export">
            <button type="button" class="text-button" data-calendar-file="${event?.symbol || ""}" data-event-date="${event?.date || ""}">
                ${icon("download")} ${label} (.ics)
            </button><span role="status" class="small"></span></div>`;
    }
    function downloadCalendar(button) {
        const {calendarFile:symbol,eventDate:date} = button.dataset;
        const status = button.nextElementSibling;
        const now = Date.now();
        const contents = clock.calendarFile(now,symbol,date);
        if (!contents) {
            status.textContent = "This date has passed. Check the source for the latest schedule.";
            return;
        }
        let url;
        try {
            url = URL.createObjectURL(new Blob([contents],{type:"text/calendar;charset=utf-8"}));
            const link = document.createElement("a");
            link.href = url;
            link.download = "TurboStocks-" + (symbol || "calendar") + "-" + (date || clock.local(now).date) + ".ics";
            document.body.appendChild(link);
            try { link.click(); } finally { link.remove(); }
            status.textContent = "Calendar file prepared. Check the source for changes before you import it.";
        } catch {
            status.textContent = "The calendar file could not be prepared. Use the publisher links above.";
        } finally {
            if (url) setTimeout(()=>URL.revokeObjectURL(url),30000);
        }
    }
    function companyEventHTML(event) {
        if (!event) return "";
        const when = event.time === null ? shortDay.format(clock.easternTime(event.date,720)) + " · date only" : stamp(event.time);
        return `<div class="company-event"><strong>Coming up</strong> · ${sourceLink(event.href,event.name)}
            <small>${event.source} · ${when}</small><p>${event.note}</p>${calendarAction(event)}</div>`;
    }
    function eventList(id, count, now = Date.now()) {
        const target = $(id);
        const compact = id === "homeEvents";
        const symbol = id === "newsEvents" ? $("newsSymbol").value : "";
        const events = clock.upcoming(now,compact ? count : Infinity).filter(event=>!symbol || event.symbol !== symbol);
        const rows = events.map(event => {
            const date = event.time ?? clock.easternTime(event.date,720);
            return `<div class="event-item">
                <time datetime="${event.date}"><b>${shortDay.formatToParts(date).find(p=>p.type==="month").value}</b> ${event.date.slice(-2)}</time>
                <div>${sourceLink(event.href,event.name)}<small>${event.source} · ${event.date.slice(0,4)}${event.time ? " · " + time.format(event.time) : " · date only"}</small>
                ${compact ? "" : `<p>${event.note}</p>`}</div></div>`;
        });
        const more = rows.length > count ? `<details class="more-events"><summary>${rows.length-count} more ${rows.length-count === 1 ? "date" : "dates"}</summary>${rows.slice(count).join("")}</details>` : "";
        const actions = !compact && rows.length ? calendarAction() : "";
        renderOnce(target,rows.slice(0,count).join("") + more + actions || `<p class="small">No confirmed dates in this calendar for the next 90 days. Check ${sourceLink(clock.sources.bls,"BLS releases")} or the ${sourceLink(clock.sources.fed,"Federal Reserve")}.</p>`);
        if (id === "newsEvents") {
            renderOnce($("newsCompanyEvent"),companyEventHTML(clock.companyEvent(symbol,now)));
            renderOnce($("newsPrimary"),primarySources(symbol));
        }
    }

    async function request(url, field) {
        const provider = field === "quotes" ? "quote" : field === "indices" ? "index" : "news";
        try {
            const response = await fetch(url, {cache:"no-store", signal:AbortSignal.timeout(12000)});
            if (response.status === 429) return {error:"Too many requests. Wait a minute before refreshing.",wait:true};
            const payload = await response.json();
            if (payload?.code === "provider_wait" && Number.isSafeInteger(payload.retryAfterSeconds) && payload.retryAfterSeconds > 0) {
                const minutes = Math.ceil(payload.retryAfterSeconds / 60);
                return {error:`The ${provider} provider is unavailable. Retry in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,wait:true};
            }
            if (payload?.code === "disabled") return {error:"External data is disabled on this server.",disabled:true};
            if (payload?.code === "unconfigured") return {error:"A licensed quote feed is not configured on this server.",unconfigured:true};
            if (response.ok && field === "quotes" && !payload.quotes?.length) {
                const time = clock.timestamp(payload.firstIntervalAt);
                if (Number.isFinite(time) && time > Date.now()) {
                    return {error:"Waiting for the first completed one-minute bar. Check again after " + stamp(time) + "."};
                }
            }
            if (response.ok && Array.isArray(payload?.[field])) return {data:payload};
        } catch {}
        return {error:navigator.onLine === false ? "You’re offline. Reconnect and refresh." :
            `The ${provider} provider is unavailable. Try refreshing later.`};
    }
    // Keep only the newest requested batch in memory. Markets can then explain a
    // price change on handoff without making another request or changing a paper price.
    let reference = null, lastRequested = 0;
    async function quotes() {
        const requestId = ++lastRequested;
        const result = await request("/api/trending-stocks","quotes");
        if (requestId === lastRequested) {
            reference = result.data || null;
            renderHomeSession(clock.session());
            showReference(currentSymbol);
        }
        return result;
    }
    function showReference(symbol) {
        const note = $("marketQuoteReference");
        const view = reference && context.snapshot(reference);
        const q = view?.all.find(item => item.symbol === symbol);
        if (q) scheduleExpiry(q);
        note.hidden = !q;
        if (!q) {
            note.replaceChildren();
            return;
        }
        renderOnce(note,`<strong>${q.symbol} market quote · ${money(q.price)}</strong>
            <b class="${tone(q.change)}">${signed(q.change,true)}</b> vs. previous close · ${quoteLabels[q.status]}
            <small>${stamp(q.marketTime)} · ${delay(q)} · ${quoteSource(view,symbol)}. For comparison only.</small>`);
    }
    const headlines = symbol => request(symbol ? "/api/search?symbol=" + encodeURIComponent(symbol) : "/api/search?q=stock%20market","articles");

    function articleHTML(article, source) {
        const byline = article.publisher ? article.publisher + " via " + source : source;
        return `<article class="news-item">${sourceLink(article.link,article.title,"headline-link")}
            <small>${escapeHTML(byline)} · ${stamp(article.time)}</small></article>`;
    }
    const newsSource = data => typeof data?.source === "string" && data.source.trim() ? data.source.trim() : "News provider";
    function showHeadlines(target, result, symbol = "") {
        const articles = context.articles(result.data,symbol);
        const source = newsSource(result.data);
        const fallback = symbol ? "" :
            sourceLink("https://www.nasdaq.com/news-and-insights","Nasdaq news");
        const message = result.error || (symbol ? "No dated reports matching " + symbol + " in the past five days." :
            "No dated headlines with usable sources in the past five days.");
        renderOnce(target,articles.length ? articles.map(article=>articleHTML(article,source)).join("") :
            `<p class="feed-note">${escapeHTML(message)} ${fallback}</p>`);
        return articles.length;
    }
    function coverage(view) {
        const partial = view.all.length < view.expected ? "Partial coverage · " : "";
        const fetched = view.fetchedAt ? " · " + (view.cached ? "cached " : "retrieved ") + stamp(view.fetchedAt) : "";
        return `${partial}${view.all.length}/${view.expected} ${view.watchOnly ? "watchlist" : "tracked"} · ${quoteSource(view)}${fetched}`;
    }
    function breadth(view) {
        const n = view.ranked.length;
        if (!n) return "";
        const segments = [[view.up,"up","positive"],[view.flat,"unchanged","neutral"],[view.down,"down","negative"]];
        return `<div class="breadth-labels">${segments.map(([count,word,cls])=>
            `<span class="${cls}"><b>${count}</b> ${word}</span>`).join("")}</div>
            <div class="breadth-track" aria-hidden="true">${segments.filter(([count])=>count).map(([count,,cls])=>
                `<span class="${cls}" style="flex:${count}"></span>`).join("")}</div>`;
    }

    const indexNumber = new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
    function indexRow(index, data) {
        const name = data.sourceUrl === "https://finance.yahoo.com/" ?
            sourceLink(data.sourceUrl + "quote/" + encodeURIComponent(index.symbol) + "/",index.name) :
            escapeHTML(index.name);
        const magnitude = Math.abs(index.points);
        const points = (index.points < 0 ? "−" : index.points > 0 ? "+" : "") +
            (magnitude > 0 && magnitude < .005 ? "under 0.01" : indexNumber.format(magnitude));
        const status = quoteLabels[index.status] + (index.afterClose ? " · timestamp after close" : "");
        const valid = !["stale","unknown"].includes(index.status);
        if (valid) scheduleExpiry(index);
        return `<div>${name}
            <p>${valid ? `<strong>${indexNumber.format(index.level)}</strong> <b class="${tone(index.points)}">${points} pts (${signed(index.change,true)})</b>` : "Level unavailable"}</p>
            <small>${status} · ${delay(index)}</small><small>As of ${stamp(index.marketTime)}</small></div>`;
    }
    // Stocks load independently. The experiment requests indexes only on
    // explicit expansion. A licensed feed may include them in its one batch.
    async function showIndices(page) {
        if (!page || page !== brief || !$("dailyBriefIndices").open) return;
        const target = $("indexLevels");
        if (!page.quotes || page.indicesPending) {
            renderOnce(target,"Checking index availability…");
            return;
        }
        if (page.quotes.data?.indexLookup === true && !page.indices) {
            page.indicesPending = true;
            renderOnce(target,"Checking index levels…");
            page.indices = await request("/api/market-indices","indices");
            page.indicesPending = false;
            if (page !== brief || !$("dailyBriefIndices").open) return;
            nextTick = 0;
        }
        const {data,error} = page.indices || page.quotes;
        const levels = context.indexLevels(data);
        const alternative = sourceLink("https://www.tradingview.com/markets/indices/quotes-us/","US indexes on TradingView");
        if (!levels.length) {
            const message = error || "This feed did not provide dated US index levels.";
            renderOnce(target,`<p class="small">${escapeHTML(message)} ${alternative}</p>`);
            return;
        }
        const source = sourceLink(data.sourceUrl, data.source || "Index provider not identified");
        const availability = levels.filter(index=>!["stale","unknown"].includes(index.status)).length;
        renderOnce(target,`<p class="small">Levels in points vs. the previous close. Indexes weight their components. The breadth count above gives each tracked stock one vote.</p>
            <div class="index-levels">${levels.map(index=>indexRow(index,data)).join("")}</div>
            <p class="small">${availability} of 3 indexes available · ${source} · ${data.cached ? "cached" : "retrieved"} ${stamp(data.fetchedAt)}.
            ${availability < 3 ? alternative : ""}</p>`);
    }
    function renderWindows(view) {
        const element = $("dailyBriefWindows");
        const comparison = context.intradayBreadth(view);
        if (!comparison) {
            if (element.contains(document.activeElement)) $("snapshotHeading").focus();
            element.replaceChildren();
            return;
        }
        const {size,day,recent,opposite,end} = comparison;
        const tally = row => `${row.up} up, ${row.flat} flat, ${row.down} down`;
        const start = time.format(end-1800000);
        const scope = view.watchOnly ? "watchlist" : "tracked";
        const focus = element.contains(document.activeElement) ? document.activeElement : null;
        renderOnce(element,`<details class="window-comparison"><summary>30 min to ${time.format(end)} · ${tally(recent)}</summary>
            <p class="small">${size} of ${view.expected} ${scope} companies had aligned observations from ${start} to ${time.format(end)}.
            For these same companies, the change since the prior close was ${tally(day)}.</p>
            ${opposite.length ? `<p class="small">These stocks moved in the opposite direction over those 30 minutes.</p>
                <div class="opposite-moves">${opposite.map(q=>`
                    <button type="button" class="secondary" data-compare="${q.symbol}" aria-controls="moverDetail">
                        <strong>${q.symbol}</strong>
                        <span>Day <b class="${tone(q.change)}">${signed(q.change,true)}</b></span>
                        <span>30 min <b class="${tone(q.observed30m.changes[30])}">${signed(q.observed30m.changes[30],true)}</b></span>
                        ${icon("arrow")}
                    </button>`).join("")}</div>` :
                '<p class="small">No company in this group showed opposite moves across the two periods.</p>'}
        </details>`);
        if (focus?.dataset?.compare && !focus.isConnected) {
            (element.querySelector(`[data-compare="${focus.dataset.compare}"]`) || element.querySelector("summary"))?.focus();
        }
    }

    // A single visible mover drives a bounded, ticker-specific news request.
    // Keep asynchronous reports tied to the exact update and selection.
    let brief = null;
    function savedSymbols() {
        return portfolioRecovery ? [] : account.watchlist.filter(symbol=>Object.hasOwn(stocks,symbol));
    }
    function scopedView(data, saved, now = Date.now()) {
        return context.snapshot(data,now,saved ? savedSymbols() : null);
    }
    function markScope(prefix,saved) {
        $(prefix+"All").setAttribute("aria-pressed",String(!saved));
        $(prefix+"Saved").setAttribute("aria-pressed",String(saved));
        $(prefix+"Saved").disabled = portfolioRecovery;
        if (prefix === "brief") $("viewMoreQuotes").querySelector("span").textContent = saved ? "Watchlist quotes" : "All quotes";
    }
    function scopeMessage() {
        return portfolioRecovery ? "Your saved watchlist is unavailable. Open Portfolio to check recovery options." :
            "Your watchlist is empty. Add a company in Markets to compare it here.";
    }
    function changeBriefScope(saved) {
        if (!brief || saved === brief.saved || (saved && portfolioRecovery)) return;
        brief.browsing = false;
        brief.saved = saved;
        markScope("brief",saved);
        if (saved && !savedSymbols().includes(brief.symbol)) brief.symbol = "";
        if (!brief.quotes) return;
        renderQuotes(brief,scopedView(brief.quotes.data,saved));
        updateStatus(brief);
        nextTick = 0;
    }
    function chooseCompany(symbol, fromKeyboard = false) {
        if (!brief?.quotes || !Object.hasOwn(stocks,symbol) || (brief.saved && !savedSymbols().includes(symbol))) return;
        const page = brief;
        page.symbol = symbol;
        // A native select can fire change for every arrow key. Keep the
        // local recap responsive but wait for confirmation before a new
        // ticker request, regardless of reading speed or browser latency.
        page.browsing = fromKeyboard;
        renderQuotes(brief,scopedView(brief.quotes.data,brief.saved));
        updateStatus(brief);
        if (!fromKeyboard && !$("moverDetail").hidden && window.matchMedia?.("(max-width: 760px)").matches) jumpTo("moverDetail");
    }
    function renderPicker(page,view) {
        const companies = (page.saved ? savedSymbols() : Object.keys(stocks)).sort();
        const picker = $("moverSymbol");
        $("moverPicker").hidden = !companies.length;
        const options = companies.map(symbol=>{
            const q = view.all.find(item=>item.symbol === symbol);
            const state = !q ? "no quote" : view.excluded.includes(q) ? quoteLabels[q.status] : "";
            const name = symbol === "AMD" ? "Advanced Micro Devices" : stocks[symbol].name;
            return `<option value="${symbol}">${symbol} · ${escapeHTML(name)}${state ? " (" + state + ")" : ""}</option>`;
        });
        renderOnce(picker,'<option value="" disabled>Choose a company</option>' + options.join(""));
        picker.value = page.symbol || "";
    }
    function updateStatus(page) {
        const status = $("dailyBriefStatus");
        status.textContent = "Quotes: " + (page.quoteMessage || "loading…") + " Headlines: " + (page.newsMessage || "loading…");
        const busy = !page.quoteMessage || !page.newsMessage;
        $("dailyBriefRefresh").setAttribute("aria-disabled", String(busy));
        status.classList.toggle("visually-hidden", !!(page.view?.ranked.length && page.news?.data && !busy));
        const sources = [];
        if (page.quotes?.data && page.view.expected) sources.push(coverage(page.view));
        if (page.news?.data) sources.push(escapeHTML(newsSource(page.news.data)) +
            (page.news.data.fetchedAt ? " · " + (page.news.data.cached ? "cached " : "retrieved ") + stamp(page.news.data.fetchedAt) : ""));
        renderOnce($("dailyBriefSources"), sources.join("<br>") || (busy ? "Waiting for providers…" : "No quote or news feed returned usable data."));
    }
    function renderSession(session, view) {
        const checks = view?.checks || [];
        state($("dailyBriefSession"),session,checks);
        $("dailyBriefDate").textContent = day.format(Date.now());
        const hours = reportedPause(checks) ? "The reported pause overrides scheduled hours." : schedule(session);
        const notes = checks.map(check=>{
            const source = check.via === "nasdaq" ? sourceLink(clock.sources.halts,"Nasdaq Trader") :
                check.via === "feed" ? quoteSource(view) : "Status provider";
            const when = Number.isFinite(check.at) ? " · " + stamp(check.at) : "";
            const paused = view.all.filter(q=>check.halted.includes(q.symbol)).map(q=>q.symbol);
            const resumed = view.all.filter(q=>check.recovering.includes(q.symbol)).map(q=>q.symbol);
            const info = check.market === "closed" ? "Market closure reported" : check.market === "halted" ? "Market-wide halt reported" :
                [paused.length && "Halt reported for " + paused.join(", "),resumed.length && "Recent resumption for " + resumed.join(", ")].filter(Boolean).join(". ");
            return `<br>${source}${when} · ${info || (check.valid ? "No tracked halt flagged" : "Trading status unavailable")}.${check.valid ? "" : " Refresh to verify. Scenarios paused."}`;
        });
        renderOnce($("dailyBriefSchedule"), `${hours} ${sourceLink(clock.sources.nyse,"Exchange hours")} · ${sourceLink(clock.sources.halts,"Trading halts")}${notes.join("")}`);
    }
    function renderQuotes(page, view) {
        page.view = view;
        const {all, ranked, excluded, session} = view;
        renderSession(session,view);
        $("briefProvider").hidden = !!page.quotes.disabled;
        const n = all.length;
        const summary = $("dailyBriefSummary");
        const movers = $("dailyBriefMovers");
        const detail = $("moverDetail");
        const active = document.activeElement;
        const readingMovers = detail.contains(active) || movers.contains(active);
        renderOnce($("dailyBriefBreadth"),breadth(view));
        renderWindows(view);
        renderPicker(page,view);
        const scope = view.watchOnly ? "watchlist" : "tracked";
        const emptyList = view.watchOnly && !view.expected;
        page.quoteMessage = emptyList ? "no saved symbols." : page.quotes.error ? "unavailable." :
            n + " " + scope + " symbol" + (n === 1 ? "" : "s") + " returned.";
        const times = stamp(view.firstTime) === stamp(view.lastTime) ? stamp(view.lastTime) :
            stamp(view.firstTime) + " – " + time.format(view.lastTime);
        const delays = [...new Set(ranked.map(delay))].join(", ");
        const basis = session.isOpen ? "Regular session" : "Historical · last session";
        const median = ranked.length < 3 ? "" : context.relativeChange(ranked[0],view) === null ?
            "Quote times or delays vary. Compare with care." :
            `Median change <b class="${tone(view.median)}">${signed(view.median,true)}</b>`;
        renderOnce($("scopeCount"),`<span class="visually-hidden">${ranked.length} comparable ${scope} symbols. </span>${median}`);
        const missing = excluded.some(q=>["halted","market-closed"].includes(q.status)) ?
            "No comparable quotes. Paused symbols are excluded from rankings and scenarios." : n ? "No quotes are recent enough to compare for this session." :
            "No usable USD quotes with a previous close were returned.";
        renderOnce(summary, emptyList ? scopeMessage() : ranked.length ?
            `${basis} vs. previous close · ${ranked.length} of ${view.expected} ${scope} stock${view.expected === 1 ? "" : "s"}.<br>
            ${quoteSource(view)} · As of ${times} · ${delays}.` : (page.quotes.error || missing));
        renderOnce($("dailyBriefExcluded"),excluded.length ?
            `<details><summary>${excluded.length} excluded from breadth and movers</summary><p class="small">${quoteSource(view)}</p>
            ${excluded.map(q=>`<p class="small">${q.symbol} · ${money(q.price)} · ${quoteLabels[q.status]} · ${stamp(q.marketTime)} · ${delay(q)}</p>`).join("")}</details>` : "");

        const selected = [...view.gainers,...view.losers];
        // A flat day can still have useful minute history. Keep it available
        // without describing a flat stock as a gainer or loser.
        const flatOnly = !selected.length && ranked.length > 0;
        const focus = flatOnly && !page.symbol ? ranked[0] :
            ranked.find(q=>q.symbol === page.symbol && !selected.includes(q));
        if (focus) selected.push(focus);
        const unavailable = page.symbol && !selected.some(q=>q.symbol === page.symbol);
        const excludedQuote = unavailable && excluded.find(q=>q.symbol === page.symbol);
        const paused = ["halted","market-closed"].includes(excludedQuote?.status);
        const notice = paused ? page.symbol + " · " + reasons[excludedQuote.status] : excludedQuote?.status === "stale" ? `The ${page.symbol} quote has expired. Refresh to check for a new price.` :
            `No comparable quote for ${page.symbol}.`;
        const omitted = unavailable ?
            `<div data-mover-unavailable><p class="feed-note">${notice}</p>
            <div class="primary-sources">
                ${sourceLink("https://www.tradingview.com/chart/?symbol=" + encodeURIComponent(stocks[page.symbol].exchange + ":" + page.symbol),page.symbol + " chart on TradingView")}
                <button type="button" class="text-button" onclick="closeDailyBriefing();openCompanyNews('${page.symbol}')">${page.symbol} news ${icon("arrow")}</button>
            </div>${primarySources(page.symbol)}
            ${companyEventHTML(clock.companyEvent(page.symbol))}</div>` : "";
        function clearSelection() {
            if ($("readRecap") === document.activeElement) $("moverSymbol").focus();
            $("readRecap").hidden = true;
            detail.hidden = true;
            detail.replaceChildren();
            $("moverSelection").textContent = unavailable ? notice : "";
            page.detailKey = "";
            if (readingMovers) $("moversHeading").focus();
        }
        if (emptyList) {
            movers.innerHTML = portfolioRecovery ?
                '<button type="button" class="secondary" onclick="closeDailyBriefing();showPage(&quot;portfolio&quot;)">Open Portfolio</button>' :
                '<button type="button" class="secondary" onclick="closeDailyBriefing();findSymbol()">Add a company in Markets</button>';
            return clearSelection();
        }
        if (!selected.length) {
            movers.innerHTML = `${omitted}<p class="feed-note">${ranked.length ? "All comparable symbols are unchanged." :
                "No comparable movers. " + sourceLink("https://www.nasdaq.com/market-activity/stocks","Browse Nasdaq")} </p>
                <p class="small">30-minute scenario unavailable. ${reportedPause(view.checks) ? "Check the exchange before trading resumes." : session.isOpen ? "A fresh quote and recent minute history are required." :
                    reasons[session.phase === "unknown" ? "calendar" : "closed"]}${session.isOpen ? "" : nextWindow(session,"closed")}</p>`;
            return clearSelection();
        }
        const group = (title,items) => `<section class="mover-group"><h4>${title}</h4>${items.map(q=>
            `<button type="button" class="mover-row" aria-controls="moverDetail" data-mover="${q.symbol}" aria-pressed="false">
                <strong>${q.symbol}${q.status==="delayed" ? "<small>Delayed</small>" : ""}</strong><span>${money(q.price)}</span><b class="${tone(q.change)}">${signed(q.change,true)}</b>
            </button>`).join("") || '<p class="small">None in this group.</p>'}</section>`;
        movers.innerHTML = `${omitted}
            ${flatOnly ? '<p class="small">All comparable symbols are unchanged from the previous close.</p>' :
                `<div class="mover-groups">${group("Gainers",view.gainers)}${group("Losers",view.losers)}</div>`}
            ${focus ? `<div class="focused-quote">${group("Selected company",[focus])}</div>` : ""}`;
        movers.querySelectorAll("[data-mover]").forEach(button=>{
            button.addEventListener("click",()=>selectMover(page,button.dataset.mover,true));
            if (active?.dataset?.mover === button.dataset.mover) button.focus({preventScroll:true});
        });
        // A refresh or expiry must never move an open recap to a different
        // company. Keep other movers available for an explicit selection.
        if (unavailable) return clearSelection();
        const initial = selected.find(q=>q.symbol === page.symbol) || selected.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change))[0];
        selectMover(page,initial.symbol);
        if (readingMovers && !active.isConnected && !movers.contains(document.activeElement)) detail.focus();
    }
    function nextWindow(session, reason, basis) {
        const open = reason === "opening" ? session.openAt :
            ["closed","near-close"].includes(reason) ? session.nextOpenAt : null;
        if (!open) return "";
        return ` A full window needs fresh one-minute data through ${stamp(open + (basis === "minute-close" ? 31 : 30) * 60000)} or later.`;
    }
    function earlierCases(quote) {
        const review = context.earlierReview(quote);
        if (!review) return "";
        const gap = value => value > 0 && value < .005 ? "under 0.01" : value.toFixed(2);
        const count = review.windows.length;
        return `<details class="case-review">
            <summary>Earlier this session · ${count} completed ${count === 1 ? "window" : "windows"}</summary>
            <p>How close was the base case? Each row uses the preceding 30 minutes to reconstruct a case, then checks it against the next 30.</p>
            <table>
                <caption>${quote.symbol} · 30-minute changes ending at the times shown</caption>
                <thead><tr><th scope="col">End time</th><th scope="col">Base</th><th scope="col">Actual</th></tr></thead>
                <tbody>${review.windows.map(row=>`<tr><th scope="row">${time.format(row.end)}</th>
                    <td>${signed(row.base,true)}</td><td>${signed(row.actual,true)}</td></tr>`).join("")}</tbody>
            </table>
            <p>Average absolute error in percentage points</p>
            <dl><div><dt>Base case</dt><dd>${gap(review.meanError)}</dd></div>
                <div><dt>No change</dt><dd>${gap(review.flatError)}</dd></div></dl>
            <p>The no-change comparison assumes the starting price held. This small retrospective uses up to three completed periods. It skips gaps and cannot establish predictive accuracy.</p>
        </details>`;
    }
    function outlook(quote, session) {
        const e = quote.estimate30m;
        if (!e) {
            const reason = Object.hasOwn(reasons,quote.scenarioReason) ? reasons[quote.scenarioReason] : reasons.missing;
            const prior = money(quote.previousPrice);
            const move = quote.change > 0 ? "gain" : "loss";
            const watch = quote.status === "historical" ?
                `At the next open, compare ${quote.symbol}’s first regular trade with the last observation of ${money(quote.price)}.` +
                (quote.change ? ` A return to ${prior} would erase the last session’s ${move}.` : "") :
                quote.change === 0 ? `Watch whether ${quote.symbol} moves away from its prior close of ${prior} as new trades arrive.` :
                `With fresh trades, check whether ${quote.symbol} stays ${quote.change > 0 ? "above" : "below"} ${prior}, the prior close. Crossing back would erase the observed ${move}.`;
            return `<h4>30-minute scenario unavailable</h4><p>${reason}${nextWindow(session,quote.scenarioReason,quote.priceBasis)}</p><p>${watch}</p>`;
        }
        const item = (name,key,condition) =>
            `<div><span>${name}</span><strong>${money(quote.price + e[key])}</strong>
            <b class="${tone(e[key])}">${signed(context.dollarDifference(quote.price + e[key], quote.price))} (${signed(e[key+"Percent"],true)})</b><p>${condition}</p></div>`;
        const upper = money(e.recentHigh), lower = money(e.recentLow);
        const up = quote.price + e.high > e.recentHigh + .005 ?
            `If a move above the recent high of ${upper} holds.` : `If the price rises toward ${upper} without breaking out.`;
        const base = Math.abs(e.move) < .005 ? "If the price holds near the latest quote." :
            `If the ${e.move > 0 ? "upward" : "downward"} trend continues at reduced strength.`;
        const down = quote.price + e.low < e.recentLow - .005 ?
            `If a move below the recent low of ${lower} holds.` : `If the price falls toward ${lower} without breaking lower.`;
        const risks = context.eventsDuringOutlook(quote).map(event=>
            `<p class="window-risk"><strong>In this window</strong> · ${sourceLink(event.href,event.name)} at ${time.format(event.time)}. The calculation cannot anticipate the release.</p>`).join("");
        const gaps = 31 - e.sampleBars;
        const gapNote = gaps === 0 ? "" : gaps === 1 ? " One missing minute was left out." : " Two missing minutes were left out.";
        const inputs = e.windowChanges.map((change,i) => [5,15,30][i] + " min " + signed(change,true)).join(" · ");
        return `<h4>Next 30 minutes <span>to ${time.format(Date.parse(quote.marketTime)+1800000)}</span></h4>
            <p>${quote.symbol} moved ${signed(e.windowChanges[2],true)} over the last 30 minutes and ${signed(e.windowChanges[0],true)} over the last five.</p>
            <p>Three illustrations from ${money(quote.price)} at ${time.format(Date.parse(quote.marketTime))}. Conditional examples only. No assigned probabilities or guarantees.</p>
            ${risks}
            <div class="scenario-grid">
                ${item("Upside","high",up)}
                ${item("Base","move",base)}
                ${item("Downside","low",down)}
            </div>
            <p>Recent minute prices ranged from ${lower} to ${upper}. A break outside that range, a new report or a halt could change the trend and volatility.</p>
            ${earlierCases(quote)}
            <details class="estimate-method">
                <summary>Inputs, assumptions &amp; risks</summary>
                <p>${e.sampleBars} one-minute observations across 30 minutes.${gapNote} Last price in the series ${money(e.lastClose)} at ${stamp(e.lastBarTime)}. ${quote.priceBasis === "minute-close" ? "Each timestamp marks the end of a completed minute. The exact trade time may differ." : "The latest minute may still be in progress."}</p>
                <p>${inputs}. ${e.directionalAgreement}/3 windows agree with the blended direction.</p>
                <p>The 5, 15 and 30-minute average log returns per minute get weights of 50%, 30% and 20%. Project 30 minutes and keep 20% when all three directions agree, 10% for two and 4% otherwise. This case uses ${Math.round(e.shrink*100)}%, capped at half the recent volatility scale.</p>
                <p>That scale is ${e.volatilityPercent.toFixed(2)}%, the square root of summed squared log returns. Upside and downside add or subtract one scale from the base log return, then convert to dollars. The distances illustrate sensitivity to changes in price. They have no statistical confidence level.</p>
                <p>Dollar changes use the prices shown. Percentages use unrounded prices. This method assumes similar volatility and liquidity. News, halts, thin trading or a reversal can move the price beyond either case. Refresh to check new observations.</p>
            </details>`;
    }
    function traceSVG(geometry, compact = false) {
        const {baseline,runs} = geometry;
        const fill = compact ? "" : `<defs>
            <linearGradient id="observedTint" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stop-color="currentColor" stop-opacity=".23"/>
                <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
            </linearGradient>
        </defs>` + runs.map(({start,line,end})=>
            `<path fill="url(#observedTint)" d="${line}L${end} 100H${start}Z"/>`).join("");
        return `<svg viewBox="0 0 300 100" preserveAspectRatio="none" fill="none" aria-hidden="true">
            ${fill}<path class="trace-base" vector-effect="non-scaling-stroke" d="M0 ${baseline}H300"/>
            ${runs.map(({line})=>`<path class="trace-line" vector-effect="non-scaling-stroke" d="${line}"/>`).join("")}
        </svg>`;
    }
    function observedChart(quote) {
        const trace = quote.observed30m || quote.partial30m;
        if (!trace) {
            if (quote.scenarioReason === quote.historyReason) return "";
            const explanation = Object.hasOwn(reasons,quote.historyReason) ? reasons[quote.historyReason] : reasons.missing;
            return `<p class="small missing-window">30-minute chart unavailable. ${explanation}</p>`;
        }
        const {changes} = trace;
        const releases = context.eventsDuringObservation(quote);
        const markers = releases.map(({minute})=>
            `<span aria-hidden="true" class="trace-schedule" style="left:${minute/30*100}%"></span>`).join("");
        const schedule = releases.map(event=>
            `<div class="trace-event"><strong>Scheduled</strong> · ${sourceLink(event.href,event.name)} · ${event.source}
                <button type="button" class="text-button" data-minute="${event.minute}" data-release="${escapeHTML(event.name)}"
                    aria-label="Inspect ${time.format(event.time)} on the ${quote.symbol} chart">Inspect ${time.format(event.time)}</button>
                <small>Check the source for publication. Timing alone cannot establish a price reaction.</small>
            </div>`).join("");
        const geometry = context.traceGeometry(changes);
        const end = clock.timestamp(trace.endTime);
        const gapCount = changes.filter(value=>value === null).length;
        const limits = geometry.low === geometry.high ? "No change from the start" :
            `${signed(geometry.low,true)} to ${signed(geometry.high,true)} from the start`;
        return `<figure class="market-trace">
            <figcaption><strong>${quote.partial30m ? "Partial history" : "Observed"} · 30 min</strong><span class="trace-reading"></span></figcaption>
            <div class="trace-plot ${tone(changes[30])}">
                ${traceSVG(geometry)}${markers}
                <span class="trace-cursor" aria-hidden="true"><i></i></span>
                <input type="range" min="0" max="30" step="1" value="30" aria-label="${quote.symbol} observed changes by minute"
                    aria-describedby="traceNote">
            </div>
            <div class="trace-axis"><span>${time.format(clock.timestamp(trace.startTime))}</span>
                <span>${shortDay.format(end)}</span><span>${time.format(end)}</span></div>
            <div id="traceNote">${quote.partial30m ? `<b>${31-gapCount} of 31 observations.</b> Gaps rule out scenarios and 30-minute rankings. ` : ""}${quoteLabels[quote.status]} · ${limits}. Drag or use arrow keys.${gapCount ? " " + gapCount + " missing minute" + (gapCount === 1 ? "." : "s.") : ""}</div>
            ${schedule}
        </figure>`;
    }
    function bindTrace(detail, trace) {
        if (!trace) return;
        const plot = detail.querySelector(".trace-plot");
        if (!plot) return;
        const input = plot.querySelector("input");
        const reading = detail.querySelector(".trace-reading");
        const {heights} = context.traceGeometry(trace.changes);
        const marker = plot.querySelector(".trace-cursor i");
        const releases = [...detail.querySelectorAll("[data-minute]")];
        const start = clock.timestamp(trace.startTime);
        function read() {
            const i = Number(input.value);
            const when = time.format(start + i*60000);
            const value = trace.changes[i];
            const label = value === null ? "No observation" : signed(value,true);
            reading.textContent = when + " · " + label;
            reading.className = "trace-reading " + tone(value);
            const events = releases.filter(button=>Number(button.dataset.minute) === i).map(button=>button.dataset.release);
            input.setAttribute("aria-valuetext", when + ", " + label + (value === null ? "" : " from " + time.format(start)) +
                (events.length ? ". Scheduled at this minute. " + events.join(", ") : ""));
            plot.style.setProperty("--at", i/30*100 + "%");
            marker.hidden = value === null;
            if (value !== null) plot.style.setProperty("--height",heights[i] + "%");
        }
        for (const button of releases) button.addEventListener("click",()=>{
            input.value = button.dataset.minute;
            read();
            input.focus();
        });
        input.addEventListener("input",read);
        // A scroll can synthesize mouse movement at the previous pointer
        // position, including after keyboard navigation to a release. While
        // the slider owns focus, let only native input (keys or drag) edit it.
        const hover = window.matchMedia?.("(hover:hover) and (pointer:fine)");
        input.addEventListener("pointermove",event=>{
            if (document.activeElement === input || !hover?.matches || event.pointerType !== "mouse" || event.buttons) return;
            const box = input.getBoundingClientRect();
            input.value = Math.round((event.clientX-box.left)/box.width*30);
            read();
        });
        input.addEventListener("pointerleave",event=>{
            if (hover?.matches && event.pointerType === "mouse" && document.activeElement !== input) {
                input.value = 30;
                read();
            }
        });
        read();
    }
    function sessionRange(q) {
        const volume = Number.isSafeInteger(q.volume) && q.volume >= 0 ? "Volume " + q.volume.toLocaleString("en-US") : "";
        const {dayLow:low, dayHigh:high, price} = q;
        if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 ||
            low > price || high < price || high - low < .005) return `<p class="small">${volume}</p>`;
        const position = (price - low) / (high - low) * 100;
        const nearHigh = position >= 50;
        const distance = Math.abs(context.dollarDifference(nearHigh ? high : low, price));
        const edge = nearHigh ? "session high" : "session low";
        const note = price === (nearHigh ? high : low) ? "At the " + edge :
            (distance < .005 ? "Under $0.01" : money(distance)) + (nearHigh ? " below " : " above ") + edge;
        return `<div class="session-range small" role="meter" aria-label="${q.symbol} price in the session range"
            aria-valuemin="${low}" aria-valuemax="${high}" aria-valuenow="${price}"
            aria-valuetext="${money(price)}, low ${money(low)}, high ${money(high)}">
            <span>Low ${money(low)}</span><span class="range-track" style="--position:${position.toFixed(2)}%"></span>
            <span>High ${money(high)}</span>
        </div><p class="small">${[note,volume].filter(Boolean).join(" · ")}</p>`;
    }
    function showRelativeChange(q,view) {
        const relative = context.relativeChange(q,view);
        const magnitude = Math.abs(relative).toFixed(2);
        const median = view.watchOnly ? "watchlist median" : "tracked median";
        const text = relative === null ? "" : Number(magnitude) === 0 ?
            `Its percentage change matched the ${median} to two decimals.` :
            `Its change was ${magnitude} percentage point${magnitude === "1.00" ? "" : "s"} ${relative > 0 ? "above" : "below"} the ${median}.`;
        const direction = context.oppositeMove(q) ?
            `Over the 30 minutes to ${time.format(clock.timestamp(q.observed30m.endTime))}, ${q.symbol} moved ${signed(q.observed30m.changes[30],true)} against its daily ${q.change > 0 ? "gain" : "loss"}.` : "";
        $("moverComparison").textContent = [text,direction].filter(Boolean).join(" ");
    }
    function draftStudy(page, symbol) {
        if (page !== brief || symbol !== page.symbol) return;
        const now = Date.now();
        const view = scopedView(page.quotes.data,page.saved,now);
        const q = view.ranked.find(item=>item.symbol === symbol);
        if (!q) return tick(true);
        const event = clock.companyEvent(symbol,now);
        const nextOpen = view.session.nextOpenAt;
        const end = clock.timestamp(q.marketTime) + 30*60000;
        const question = q.estimate30m ? `How did ${symbol} trade in the 30 minutes to ${time.format(end)}?` :
            q.status === "historical" && nextOpen ? `How did ${symbol} open on ${eventDay.format(nextOpen)} compared with the last close?` :
            `How did ${symbol} change relative to its prior close?`;
        const check = q.estimate30m ?
            "Compare the observed change over that window with the three scenarios. What changed during the interval?" :
            "Compare two dated observations. What does the company’s own reporting confirm?";
        const parts = [
            `Daily Market Update · ${stamp(q.marketTime)} · ${quoteLabels[q.status]} · ${delay(q)}`,
            check
        ];
        // The existing journal stores an editable question, dates and public
        // references. Never copy provider prices, bars or news text into notes.
        function add(line) {
            if (parts.join("\n").length + line.length + 1 <= 620) parts.push(line);
        }
        if (event) {
            const when = event.time ? stamp(event.time) : shortDay.format(clock.easternTime(event.date,720));
            add(`Watch · ${event.name} · ${when}`);
        }
        const source = quoteUrl(view,symbol);
        const references = ["Investor relations · " + context.issuer(symbol),
            event ? "Event source · " + event.href : "SEC filings · " + context.filings(symbol)];
        const quoteLine = "Quote source · " + source;
        if (source && source.length <= 160 && [...parts,quoteLine,...references].join("\n").length <= 620) add(quoteLine);
        references.forEach(add);
        close();
        startStockJournalEntry(symbol,{
            question, plan:parts.join("\n"),
            risk:"Check what was public at the quote time. A later report may describe an earlier event. Look for evidence before inferring a cause."
        });
    }

    function selectMover(page, symbol, requested = false) {
        const q = page.view.ranked.find(quote=>quote.symbol === symbol);
        if (!q || page !== brief) return;
        page.symbol = symbol;
        $("moverSymbol").value = symbol;
        $("readRecap").hidden = false;
        $("readRecap").setAttribute("aria-label","Recap for " + symbol);
        if (requested) {
            page.browsing = false;
            $("dailyBriefMovers").querySelector("[data-mover-unavailable]")?.remove();
            const extra = $("dailyBriefMovers").querySelector(".focused-quote");
            if (extra && !extra.querySelector(`[data-mover="${symbol}"]`)) extra.remove();
        }
        $("dailyBriefMovers").querySelectorAll("[data-mover]").forEach(button=>{
            button.setAttribute("aria-pressed",String(button.dataset.mover === symbol));
        });
        const detail = $("moverDetail");
        const event = clock.companyEvent(symbol);
        const focusOnMobile = () => {
            if (requested && window.matchMedia?.("(max-width: 760px)").matches) {
                detail.focus({preventScroll:true});
                detail.scrollIntoView({block:"start"});
            }
        };
        // A refresh creates a new page. Within a page, only a selection or time
        // boundary should replace the recap and its disclosure / source links.
        const key = [symbol,q.status,q.scenarioReason,q.observed30m?.endTime,q.partial30m?.endTime,event?.date].join("|");
        if (key === page.detailKey) {
            showRelativeChange(q,page.view);
            if (requested) fillRelated(page);
            focusOnMobile();
            return;
        }
        page.detailKey = key;
        page.eventDate = event?.date;
        detail.hidden = false;
        $("moverSelection").textContent = symbol + " selected. " + money(q.price) + ", " + signed(q.change,true) +
            (q.estimate30m ? ". Scenarios available." : ". No 30-minute scenario.");
        detail.innerHTML = `
            <div class="mover-heading">
                <h4 class="mover-name">${companyMark(symbol)} ${symbol} <span>${escapeHTML(stocks[symbol].name)}</span></h4>
                <button type="button" class="text-button" data-outlook aria-controls="moverOutlook" aria-label="Jump to ${symbol} outlook">Outlook ${icon("down")}</button>
            </div>
            <p><strong>Observed</strong> · ${symbol} ${q.change === 0 ? `was unchanged from the previous close of ${money(q.price)}` :
                `${q.change > 0 ? "rose" : "fell"} ${context.dollarDifference(q.price,q.previousPrice) === 0 ? "less than $0.01" : money(Math.abs(context.dollarDifference(q.price,q.previousPrice)))} (${signed(q.change,true)}) from ${money(q.previousPrice)} at the previous close to ${money(q.price)}`}.</p>
            <p id="moverComparison"></p>
            ${sessionRange(q)}
            <p class="small">${quoteLabels[q.status]} · ${stamp(q.marketTime)} · ${delay(q)} · ${quoteSource(page.view,symbol)}</p>
            ${observedChart(q)}
            <section class="mover-news"><h4>Related reporting</h4><div id="moverNews" role="status"></div>
                <p class="small">A related headline alone cannot establish what caused the move.</p>
                ${primarySources(symbol)}
            </section>
            ${companyEventHTML(event)}
            <section class="mover-outlook" id="moverOutlook" tabindex="-1" aria-label="${symbol} 30-minute outlook">${outlook(q,page.view.session)}</section>
            <div class="row-actions"><button type="button" class="secondary" onclick="closeDailyBriefing();openStock('${symbol}')">Study ${symbol} ${icon("arrow")}</button>
            <button type="button" class="secondary" data-draft-study>${icon("journal")} Draft a journal entry</button>
            <button type="button" class="text-button" onclick="closeDailyBriefing();openCompanyNews('${symbol}')">More news</button></div>`;
        showRelativeChange(q,page.view);
        bindTrace(detail,q.observed30m || q.partial30m);
        detail.setAttribute("aria-label", symbol + " recap and 30-minute outlook");
        detail.querySelector("[data-draft-study]")?.addEventListener("click",()=>draftStudy(page,symbol));
        detail.querySelector("[data-outlook]")?.addEventListener("click",()=>jumpTo("moverOutlook"));
        focusOnMobile();
        fillRelated(page);
    }
    async function fillRelated(page, allowLookup = true) {
        const symbol = page.symbol;
        const target = $("moverNews");
        if (!target || !symbol || page !== brief) return;
        const quote = page.view.ranked.find(q=>q.symbol === symbol);
        if (!quote) return;
        function report(data) {
            const related = context.recapReports(data,quote);
            if (!related.length) return false;
            const timing = {
                before:"Published before this trading session.",
                during:"Published during this session.",
                after:"Published after this quote was recorded."
            };
            const prompt = related.map(({article})=>context.readingPrompt(article.title)).find(Boolean);
            renderOnce(target,related.map(({article,timing:when})=>
                articleHTML(article,newsSource(data)) + `<span class="report-timing">${timing[when]}</span>`
            ).join("") + (prompt ? `<p class="reading-prompt">${escapeHTML(prompt)}</p>` : ""));
            return true;
        }
        if (report(page.news?.data)) return;
        if (page.news?.error) {
            renderOnce(target,escapeHTML(page.news.error));
            return;
        }
        if (!page.related.has(symbol)) {
            if (page.browsing) {
                renderOnce(target,"Press Enter or Tab in the company selector to check " + symbol + " coverage.");
                return;
            }
            if (!allowLookup) {
                renderOnce(target,"The earlier report is over five days old. Refresh for recent coverage.");
                return;
            }
            renderOnce(target,"Checking dated reports for " + symbol + "…");
            if (!page.news) return;
            page.related.set(symbol,headlines(symbol));
        }
        const result = await page.related.get(symbol);
        if (brief !== page || page.symbol !== symbol || target !== $("moverNews")) return;
        if (!report(result.data)) renderOnce(target,escapeHTML(result.error ||
            "No linked report naming " + symbol + " was found in the past five days."));
    }
    function renderBriefNews(page, allowLookup) {
        const count = showHeadlines($("dailyBriefNews"),page.news);
        const message = page.news.error ? "unavailable." : count + " returned.";
        if (message !== page.newsMessage) {
            page.newsMessage = message;
            updateStatus(page);
        }
        if (page.view) fillRelated(page,allowLookup);
    }
    async function open(preferredSymbol) {
        const modal = $("dailyBriefModal");
        const alreadyOpen = modal.classList.contains("open");
        const focus = Object.hasOwn(stocks,preferredSymbol) ? preferredSymbol : "";
        const inSaved = document.body.dataset.page === "trending" && !focus && trendSaved && !portfolioRecovery;
        const page = {symbol:brief?.symbol || focus, saved:brief?.saved ?? inSaved, related:new Map()};
        brief = page;
        showDialog("dailyBriefModal");
        if (!alreadyOpen) {
            $("dailyBriefBody").scrollTop = 0;
            $("dailyBriefIndices").open = false;
        }
        $("briefProvider").open = false;
        $("briefProvider").hidden = true;
        toggleBriefProvider(false);
        $("indexLevels").replaceChildren();
        showIndices(page);
        renderSession(clock.session());
        markScope("brief",page.saved);
        $("moverPicker").hidden = true;
        $("scopeCount").replaceChildren();
        eventList("dailyBriefEvents",4);
        for (const id of ["dailyBriefBreadth","dailyBriefWindows","dailyBriefExcluded","dailyBriefMovers","dailyBriefNews","moverDetail"]) $(id).replaceChildren();
        $("moverDetail").hidden = true;
        $("moverSelection").textContent = "";
        $("dailyBriefSummary").textContent = "Checking the tracked companies…";
        $("dailyBriefNews").textContent = "Loading headlines…";
        updateStatus(page);
        await Promise.all([
            quotes().then(result=>{
                if (brief !== page) return;
                page.quotes = result;
                showIndices(page);
                nextTick = 0;
                renderQuotes(page,scopedView(result.data,page.saved));
                updateStatus(page);
            }),
            headlines().then(result=>{
                if (brief !== page) return;
                page.news = result;
                renderBriefNews(page,true);
            })
        ]);
    }
    function close() {
        brief = null;
        $("briefProvider").open = false;
        toggleBriefProvider(false);
        hideDialog("dailyBriefModal");
    }

    let lastTrend = null, trendPending = false, trendCheckedAt = 0, newsRequest = 0, newsResult = null;
    let newsPendingFor = null;
    let trendSaved = false;
    function openQuotes() {
        trendSaved = !!brief?.saved;
        close();
        showPage("trending");
    }
    function trendFilter(saved) {
        if (saved && portfolioRecovery) return;
        trendSaved = saved;
        const short = {"day-up":"Day ↓", "day-down":"Day ↑", "half-up":"30m ↓", "half-down":"30m ↑", symbol:"A–Z"};
        $("shortSort").textContent = short[$("trendSort").value] || short["day-up"];
        markScope("trend",saved);
        if (lastTrend && !trendPending) showTrending();
    }
    function trendWindow(q, amplitude) {
        const trace = q.observed30m;
        const prefix = '<span class="trend-period">30 min </span>';
        if (!trace) {
            const short = {
                gaps:"History gaps", opening:"Opening session", missing:"No minute data",
                "bars-stale":"Older history", stale:"Stale price", unknown:"Time unknown",
                halted:"Halt reported", "market-closed":"Closure reported",
                interval:"Wrong interval", "history-invalid":"History unverified"
            };
            const reason = Object.hasOwn(short,q.historyReason) ? short[q.historyReason] : "Conflicting data";
            return `<span class="trend-window neutral"><span>${prefix}Unavailable<small>${reason}</small></span></span>`;
        }
        const change = trace.changes[30];
        const geometry = context.traceGeometry(trace.changes,amplitude);
        const at = time.format(clock.timestamp(trace.endTime));
        const sameMinute = at === time.format(clock.timestamp(q.marketTime));
        return `<span class="trend-window ${tone(change)}">${traceSVG(geometry,true)}
            <span>${prefix}${signed(change,true)}<small class="${sameMinute ? "same-minute" : ""}">to ${at}</small></span></span>`;
    }
    function showTrending(now = Date.now()) {
        const view = scopedView(lastTrend.data,trendSaved,now);
        view.ranked.forEach(scheduleExpiry);
        const feed = $("trendingList");
        const status = $("trendingSymbolsStatus");
        const session = view.session;
        $("trendingSession").textContent = trendHours(session,view.checks);
        markScope("trend",trendSaved);
        if (trendSaved && !view.expected) {
            status.textContent = scopeMessage();
            renderOnce(feed,portfolioRecovery ?
                '<button type="button" class="text-button" onclick="showPage(&quot;portfolio&quot;)">Open Portfolio</button>' :
                '<button type="button" class="text-button" onclick="findSymbol()">Add a company in Markets</button>');
            return;
        }
        if (!view.all.length) {
            status.textContent = lastTrend.error || (trendSaved ? "No watchlist quotes were returned. Try All tracked or refresh later." :
                "No usable quotes. Refresh to check the feed again.");
            renderOnce(feed,`<div class="feed-note">
                ${lastTrend.disabled ? "" : '<button type="button" class="text-button" data-provider-quotes>View TradingView quotes ' + icon("down") + '</button> · '}
                ${sourceLink("https://www.nasdaq.com/market-activity/stocks","Browse Nasdaq stocks")}
                <p class="small">Practice prices remain available in Markets.</p></div>`);
            return;
        }
        const traces = view.ranked.filter(q=>q.observed30m);
        const observed = traces.length;
        // One vertical scale across the visible list. A small move should
        // never fill as much space as a much larger one just above it.
        const amplitude = Math.max(0,...traces.flatMap(q=>q.observed30m.changes.filter(Number.isFinite).map(Math.abs)));
        const delayNote = view.ranked.length >= 3 && context.relativeChange(view.ranked[0],view) === null ?
            " · Quote times or delays vary." : "";
        renderOnce(status,coverage(view) + " · " + observed + " with 30-minute history" + delayNote +
            (view.excluded.length ? " · Excluded prices appear last." : ""));
        const active = feed.contains(document.activeElement) ? document.activeElement.dataset.ticker : null;
        renderOnce(feed,`<div class="trend-head" aria-hidden="true"><span>Company</span><span>USD</span><span>Day</span><span>30 min · observed</span><span>As of · Eastern</span></div>` +
            context.trendOrder(view,$("trendSort").value).map(q=>`
                <button type="button" class="trend-row" data-ticker="${q.symbol}" onclick="openStock('${q.symbol}')">
                    <span class="company-line">${companyMark(q.symbol)}<span><strong>${q.symbol}</strong><small>${escapeHTML(stocks[q.symbol].name)}</small></span></span>
                    <strong>${money(q.price)}</strong>
                    <span class="${tone(q.change)}"><span class="visually-hidden">Day change </span>${signed(q.change,true)}<small>${signed(context.dollarDifference(q.price,q.previousPrice))}</small></span>
                    ${trendWindow(q,amplitude)}
                    <span>${stamp(q.marketTime)}<small>${quoteLabels[q.status]} · ${delay(q)}</small></span>
                </button>`).join("") +
            (observed > 1 ? '<p class="small trend-scale">The 30-minute charts share a percentage scale. Each dashed line marks the starting price.</p>' : ""));
        if (active) (feed.querySelector('[data-ticker="' + active + '"]') || $("trendRefresh")).focus({preventScroll:true});
    }
    async function refreshTrending(automatic = false) {
        if (trendPending || (automatic && (brief || lastTrend?.disabled || lastTrend?.unconfigured || Date.now() - trendCheckedAt < 45000))) return;
        trendCheckedAt = Date.now();
        trendPending = true;
        markScope("trend",trendSaved);
        $("trendRefresh").setAttribute("aria-disabled","true");
        $("trendingSymbolsStatus").textContent = "Checking provider quotes…";
        $("trendingList").setAttribute("aria-busy","true");
        try {
            lastTrend = await quotes();
            showTrending();
        } finally {
            trendPending = false;
            $("trendRefresh").setAttribute("aria-disabled","false");
            $("trendingList").setAttribute("aria-busy","false");
        }
    }
    async function refreshNews() {
        const symbol = $("newsSymbol").value;
        if (location.hash === "#news" && history.state?.turboSymbol !== symbol) {
            history.replaceState({turboSymbol:symbol}, "", "#news");
        }
        eventList("newsEvents",5);
        if (newsPendingFor === symbol) return;
        newsPendingFor = symbol;
        const requestId = ++newsRequest;
        newsResult = null;
        $("newsStatus").textContent = "Loading " + (symbol || "market") + " headlines…";
        $("newsRefresh").setAttribute("aria-disabled","true");
        $("newsHeadlines").replaceChildren();
        const result = await headlines(symbol);
        if (requestId !== newsRequest) return;
        newsPendingFor = null;
        newsResult = {result,symbol};
        paintNews();
        $("newsRefresh").setAttribute("aria-disabled","false");
    }
    function paintNews() {
        const {result,symbol} = newsResult;
        const count = showHeadlines($("newsHeadlines"),result,symbol);
        $("newsStatus").textContent = result.error ? "News unavailable" :
            count + " from the past five days · " + newsSource(result.data) +
            (result.data?.cached ? " · cached " : " · retrieved ") + stamp(result.data?.fetchedAt);
    }

    let watchMode = "practice", watchResult = null, watchPending = false;
    function watchlist() {
        if (watchMode === "practice") return null;
        const view = scopedView(watchResult?.data,true);
        view.ranked.forEach(scheduleExpiry);
        return {loading:watchPending, view, error:watchResult?.error};
    }
    async function refreshWatch() {
        if (watchPending || watchMode !== "market") return;
        watchPending = true;
        watchResult = null;
        $("watchRefresh").setAttribute("aria-disabled","true");
        renderWatchlist();
        try {
            watchResult = await quotes();
        } finally {
            watchPending = false;
            $("watchRefresh").setAttribute("aria-disabled","false");
            renderWatchlist();
        }
    }
    function setWatchMode(mode) {
        if (watchMode === mode) return;
        watchMode = mode;
        const practice = mode === "practice";
        $("practiceView").setAttribute("aria-pressed",String(practice));
        $("marketView").setAttribute("aria-pressed",String(!practice));
        $("watchRefresh").hidden = practice;
        if (practice || watchPending) renderWatchlist();
        else return refreshWatch();
    }

    // Re-evaluate at the quote/bar expiry boundary, on session changes and after
    // backgrounding. Do not poll the providers while people read the dialog.
    let nextTick = 0, lastPhase = "", lastMinute = 0;
    function scheduleExpiry(quote) {
        const maxAge = (5 + (quote.delayMinutes || 0)) * 60000;
        for (const last of [quote.marketTime,quote.observed30m?.endTime,quote.partial30m?.endTime]) {
            const expiry = clock.timestamp(last) + maxAge;
            if (expiry >= Date.now()) nextTick = Math.min(nextTick,expiry+1);
        }
    }
    function tick(force = false) {
        const now = Date.now();
        if (!force && (document.visibilityState === "hidden" || now < nextTick)) return;
        const session = clock.session(now);
        const phase = session.date + session.phase;
        const minute = Math.floor(now / 60000);
        const transition = phase !== lastPhase;
        const changedMinute = minute !== lastMinute;
        nextTick = (minute + 1) * 60000;
        if (transition || force) {
            renderHomeSession(session);
            if (brief && !brief.quotes) renderSession(session);
            $("trendingSession").textContent = trendHours(session);
        }
        if (changedMinute || force) {
            eventList("homeEvents",2,now);
            eventList("newsEvents",5,now);
            if (brief) {
                eventList("dailyBriefEvents",4,now);
                if (brief.news?.data) renderBriefNews(brief,false);
            }
        }
        if (brief?.quotes) {
            showIndices(brief);
            const view = scopedView(brief.quotes.data,brief.saved,now);
            const previous = brief.view;
            const needsUpdate = transition || view.checks.some((check,i)=>check.valid !== previous.checks[i]?.valid) || view.expected !== previous.expected || view.all.length !== previous.all.length ||
                view.all.some((q,i) => q.symbol !== previous.all[i].symbol || q.status !== previous.all[i].status || q.scenarioReason !== previous.all[i].scenarioReason ||
                    q.observed30m?.endTime !== previous.all[i].observed30m?.endTime || q.partial30m?.endTime !== previous.all[i].partial30m?.endTime);
            const eventChanged = brief.detailKey && (changedMinute || force) &&
                brief.eventDate !== clock.companyEvent(brief.symbol,now)?.date;
            if (needsUpdate || eventChanged) {
                renderQuotes(brief,view);
                updateStatus(brief);
            }
            for (const check of view.checks) {
                if (check.valid) nextTick = Math.min(nextTick,check.at + 180001);
            }
            for (const q of view.ranked) {
                scheduleExpiry(q);
                for (const expiry of [clock.timestamp(q.estimate30m?.lastBarTime)+300000,session.closeAt-1800000]) {
                    if (expiry >= now) nextTick = Math.min(nextTick,expiry+1);
                }
            }
        }
        if (reference && document.querySelector("#markets-page.active")) showReference(currentSymbol);
        if (lastTrend && !trendPending && document.querySelector("#trending-page.active")) showTrending(now);
        if (watchMode === "market" && !watchPending && document.querySelector("#home-page.active")) renderWatchlist();
        if ((changedMinute || force) && newsResult && document.querySelector("#news-page.active")) paintNews();
        lastMinute = minute;
        lastPhase = phase;
    }
    function jumpTo(id) {
        const region = $(id);
        region.focus({preventScroll:true});
        region.scrollIntoView({block:"start"});
    }
    function initialize() {
        document.addEventListener("click",event=>{
            const button = event.target.closest?.("button[data-calendar-file]");
            if (button) downloadCalendar(button);
        });
        $("trendAll").addEventListener("click",()=>trendFilter(false));
        $("trendSaved").addEventListener("click",()=>trendFilter(true));
        $("trendSort").addEventListener("change",()=>trendFilter(trendSaved));
        $("viewMoreQuotes").addEventListener("click",openQuotes);
        $("dailyBriefIndices").addEventListener("toggle",()=>showIndices(brief));
        $("briefProvider").addEventListener("toggle",event=>{
            toggleBriefProvider(brief && !event.currentTarget.hidden && event.currentTarget.open);
        });
        $("trendingList").addEventListener("click",event=>{
            if (event.target.closest?.("[data-provider-quotes]")) jumpTo("providerQuotesTitle");
        });
        $("dailyBriefWindows").addEventListener("click",event=>{
            const button = event.target.closest("[data-compare]");
            if (!button || !brief) return;
            chooseCompany(button.dataset.compare);
            if (document.activeElement !== $("moverDetail")) jumpTo($("moverDetail").hidden ? "moversHeading" : "moverDetail");
        });
        $("briefAll").addEventListener("click",()=>changeBriefScope(false));
        $("briefSaved").addEventListener("click",()=>changeBriefScope(true));
        const picker = $("moverSymbol");
        let keyboardSelection = false;
        function confirmCompany() {
            if (!brief?.browsing) return;
            brief.browsing = false;
            fillRelated(brief);
        }
        picker.addEventListener("keydown",event=>{
            keyboardSelection = true;
            if (event.key === "Enter") confirmCompany();
        });
        picker.addEventListener("pointerdown",()=>{keyboardSelection = false;});
        picker.addEventListener("blur",event=>{
            keyboardSelection = false;
            if (!event.relatedTarget?.closest("[data-mover],[data-compare],#briefSaved,#briefAll,#dailyBriefRefresh,.close")) confirmCompany();
        });
        picker.addEventListener("change",()=>chooseCompany(picker.value,keyboardSelection && document.activeElement === picker));
        $("readRecap").addEventListener("click",()=>{
            confirmCompany();
            jumpTo("moverDetail");
        });
        document.querySelectorAll("[data-brief-target]").forEach(button=>{
            button.addEventListener("click",()=>jumpTo(button.dataset.briefTarget));
        });
        for (const stock of Object.values(stocks)) {
            const option = document.createElement("option");
            option.value = stock.symbol;
            option.textContent = stock.symbol + " · " + stock.name;
            $("newsSymbol").appendChild(option);
        }
        tick(true);
        window.setInterval(tick,1000);
        document.addEventListener("visibilitychange",()=>{ if (document.visibilityState === "visible") tick(true); });
    }
    return {open, close, initialize, showReference, watchlist, setWatchMode, refreshWatch, refreshTrending, refreshNews,
        signed, tone, delay, stamp, coverage, quoteLabels, tick, renderOnce};
})();

function openDailyBriefing() {
    const page = document.body.dataset.page;
    const focus = page === "markets" ? currentSymbol : page === "news" ? $("newsSymbol").value : "";
    return MarketDesk.open(focus);
}
function closeDailyBriefing() { MarketDesk.close(); }
function refreshDailyBriefing() {
    if ($("dailyBriefRefresh").getAttribute("aria-disabled") !== "true") return openDailyBriefing();
}
function refreshTrendingSymbols() { return MarketDesk.refreshTrending(); }
function refreshHeadlines() { return MarketDesk.refreshNews(); }
function refreshWatchlist() { return MarketDesk.refreshWatch(); }
function setWatchlistMode(mode) { return MarketDesk.setWatchMode(mode); }
function openCompanyNews(symbol) {
    if (!Object.hasOwn(stocks,symbol)) return;
    $("newsSymbol").value = symbol;
    showPage("news");
}
