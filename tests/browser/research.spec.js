"use strict";
const {test,expect,visit,openUpdate,installFeeds,quotes,openTime,closedTime} = require("./fixtures");

test("a phone can turn a closed-session recap into a sourced journal draft and return to the same company",async({page})=>{
    await page.setViewportSize({width:375,height:780});
    await installFeeds(page,closedTime);
    await visit(page);
    await openUpdate(page);
    await page.locator('[data-mover="NFLX"]').click();
    await page.getByRole("button",{name:"Draft a journal entry"}).click();
    await expect(page.locator("#portfolio-page")).toBeVisible();
    await expect(page.locator("#journalQuestion")).toBeFocused();
    await expect(page.locator("#journalQuestion")).toHaveValue(/NFLX open on Mon, Dec 28/);
    await expect(page.locator("#journalSymbol")).toHaveValue("NFLX");
    await expect.poll(()=>page.locator("#journalQuestion").evaluate(el=>
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(page.locator("#journalStatus")).toContainText("Draft from");
    const plan = await page.locator("#journalPlan").inputValue();
    expect(plan).toContain("Dec 24, 2026");
    expect(plan).toContain("1:00 PM EST");
    expect(plan).toContain("Historical");
    expect(plan).toContain("Jan 21, 2027");
    expect(plan).not.toContain("https://");
    await expect(page.locator("#journalSources a")).toHaveCount(3);
    await expect(page.locator("#journalSources a").last()).toHaveAttribute("href",/^https:\/\/ir\.netflix\.net\//);
    await expect(page.locator("#journalRoom")).toContainText("characters left");
    expect(plan).not.toContain("$");
    await expect(page.locator("#journalRisk")).toHaveValue(/before inferring a cause/);
    await page.locator("#journalQuestion").fill("What did Netflix confirm?");
    await expect(page.locator("#journalList .journal-entry")).toHaveCount(0);
    await page.locator('[data-page="home"]:visible').first().click();
    await openUpdate(page);
    await page.locator('[data-mover="AMD"]').click();
    await page.locator("[data-draft-study]").click();
    await expect(page.locator("#journalStatus")).toContainText("Save or cancel");
    await expect(page.locator("#journalQuestion")).toHaveValue("What did Netflix confirm?");
    await expect(page.locator("#journalSymbol")).toHaveValue("NFLX");
    await expect(page.locator("#journalPlan")).toHaveValue(plan);
    await page.locator("#journalSave").click();
    await expect(page.locator("#journalForm")).toBeHidden();
    await page.reload();
    await page.locator(".journal-entry summary").click();
    const links = page.locator(".journal-entry-body a");
    await expect(links).toHaveCount(3);
    await expect(links.nth(2)).toHaveAttribute("href",/^https:\/\/ir\.netflix\.net\/.+Financial-Results/);
    const revisit = page.getByRole("button",{name:"Latest NFLX update"});
    await revisit.click();
    await expect(page.locator(".mover-name")).toContainText("NFLX");
    await page.keyboard.press("Escape");
    await expect(revisit).toBeFocused();
    expect(await page.evaluate(()=>account.history.length)).toBe(0);
});

test("open-session journal questions carry the ET horizon without saving any feed prices",async({page})=>{
    await installFeeds(page,openTime);
    await visit(page);
    await openUpdate(page);
    await page.locator("[data-draft-study]").click();
    await expect(page.locator("#journalQuestion")).toHaveValue(/AAPL.*30 minutes.*12:15 PM EST/);
    await expect(page.locator("#journalPlan")).toHaveValue(/11:45 AM EST.*Recent.*\nCompare the observed change/);
    await expect(page.locator("#journalPlan")).not.toHaveValue(/\$/);
    await expect(page.locator("#journalList .journal-entry")).toHaveCount(0);
    const links=page.locator("#journalSources a");
    await expect(links.last()).toHaveAttribute("href","https://www.sec.gov/edgar/browse/?CIK=320193");
    const plan=page.locator("#journalPlan");
    await page.locator("#journalSave").click();
    await page.locator(".journal-entry summary").click();
    await page.getByRole("button",{name:"Edit or review entry"}).click();
    await expect(links).toHaveCount(3);
    await expect(plan).not.toHaveValue(/https:/);
    await page.getByRole("button",{name:"Edit as text"}).click();
    await expect(plan).toBeFocused();
    await expect(plan).toHaveAttribute("maxlength","800");
    await expect(plan).toHaveValue(/SEC filings · https:.*CIK=320193/);
    await expect(links).toHaveCount(0);
    await plan.fill("I will use my own observations instead.");
    await page.locator("#journalSave").click();
    await expect(page.locator(".journal-entry-body a")).toHaveCount(0);
});

test("an observed window keeps missing minutes empty and exposes each value by keyboard",async({page})=>{
    await installFeeds(page);
    const response = quotes();
    response.quotes[0].observed30m.changes[14] = null;
    response.quotes[0].estimate30m.sampleBars = 30;
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:response}));
    await visit(page);
    await openUpdate(page);
    const slider = page.getByRole("slider",{name:"AAPL observed changes by minute"});
    await expect(slider).toHaveAttribute("aria-valuetext","11:45 AM EST, +1.47% from 11:15 AM EST");
    await expect(page.locator(".market-trace .trace-line")).toHaveCount(2);
    await expect(page.locator("#traceNote")).toContainText("1 missing minute.");
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext","11:15 AM EST, 0.00% from 11:15 AM EST");
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext",/^11:16 AM EST/);
    await slider.click({position:{x:(await slider.boundingBox()).width*14/30,y:35}});
    await expect(slider).toHaveAttribute("aria-valuetext","11:29 AM EST, No observation");
    await expect(page.locator(".trace-cursor i")).toBeHidden();
    await expect(page.locator(".trace-reading")).toContainText("No observation");
    await slider.press("End");
    await expect(page.locator(".trace-cursor i")).toBeVisible();
    await page.clock.setFixedTime(new Date(openTime+301000));
    await expect(slider).toHaveCount(0);
    await expect(page.locator(".market-trace")).toHaveCount(0);
    await expect(page.locator("#moversHeading")).toBeFocused();
});

test.describe("observed holiday history on a touch screen",()=>{
    test.use({hasTouch:true,isMobile:process.env.PLAYWRIGHT_BROWSER !== "firefox",viewport:{width:360,height:780}});
    test("a dated historical trace is interactive without implying an outlook",async({page})=>{
        await installFeeds(page,closedTime);
        await visit(page);
        await openUpdate(page);
        const slider = page.getByRole("slider",{name:"AAPL observed changes by minute"});
        await expect(page.locator(".market-trace")).toContainText("Dec 24, 2026");
        await expect(page.locator("#traceNote")).toContainText("Historical");
        await expect(page.locator(".scenario-grid")).toHaveCount(0);
        await slider.tap();
        await expect(slider).toHaveAttribute("aria-valuetext",/^12:45 PM EST/);
        await page.locator('[data-mover="NVDA"]').tap();
        await expect(page.getByRole("slider",{name:"NVDA observed changes by minute"})).toHaveAttribute("aria-valuetext",/^1:00 PM EST, −/);
        await expect(page.locator("#moverOutlook")).toContainText("closed");
    });
});

test("switching snapshot scope reuses quotes and keeps the selected watchlist company on refresh",async({page})=>{
    let requests = 0;
    await installFeeds(page);
    await page.route("**/api/trending-stocks",route=>{
        requests++;
        return route.fulfill({json:quotes()});
    });
    await visit(page);
    await openUpdate(page);
    const picker = page.getByRole("combobox",{name:"Inspect company"});
    await picker.selectOption("GOOGL");
    await expect(page.locator(".focused-quote [data-mover=GOOGL]")).toHaveAttribute("aria-pressed","true");
    await expect(page.locator("#moverDetail")).toContainText("GOOGL was unchanged");
    await expect(page.locator("#moverNews")).toContainText("GOOGL report");
    await page.locator("[data-mover=TSLA]").click();
    await expect(picker).toHaveValue("TSLA");
    await expect(page.locator(".focused-quote")).toHaveCount(0);
    await page.locator("#briefSaved").click();
    await expect(page.locator("#briefSaved")).toHaveAttribute("aria-pressed","true");
    await expect(page.locator("#dailyBriefSummary")).toContainText("3 of 3 watchlist stocks");
    await expect(page.locator("#dailyBriefSources")).toContainText("3/3 watchlist");
    await expect(page.locator(".breadth-labels span")).toHaveText(["2 up","0 unchanged","1 down"]);
    await expect(page.locator("#scopeCount")).toContainText("Median change +2.01%");
    await expect(page.locator("#moverComparison")).toContainText("watchlist median");
    await expect(page.locator(".mover-row strong")).toHaveText(["AAPL","TSLA","NVDA"]);
    await expect(picker.locator("option:enabled")).toHaveCount(3);
    await expect(picker).toHaveValue("TSLA");
    expect(requests).toBe(1);
    await page.locator("#dailyBriefRefresh").click();
    await expect(page.locator("#dailyBriefSummary")).toContainText("3 of 3 watchlist stocks");
    await expect(page.locator("#moverDetail")).toContainText("TSLA rose");
    await expect(picker).toHaveValue("TSLA");
    await page.locator("#briefAll").click();
    await expect(page.locator("#dailyBriefSummary")).toContainText("12 of 12 tracked");
    await expect(page.locator("#moverComparison")).toContainText("tracked median");
    expect(requests).toBe(2);
    expect(await page.evaluate(()=>account.watchlist)).toEqual(["AAPL","NVDA","TSLA"]);
});

test("the watchlist scope handles a partial feed and discloses a missing company without changing focus",async({page})=>{
    await page.setViewportSize({width:320,height:736});
    const response = quotes();
    response.quotes = response.quotes.filter(q=>q.symbol !== "TSLA");
    response.quotes.find(q=>q.symbol === "NVDA").delayMinutes = 15;
    await installFeeds(page);
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:response}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#scopeCount")).toContainText("delays vary");
    await expect(page.locator("#moverComparison")).toBeEmpty();
    await page.locator("#moverSymbol").selectOption("NFLX");
    await expect(page.locator("#moverDetail")).toBeFocused();
    await page.locator("#briefSaved").click();
    await expect(page.locator("#dailyBriefSummary")).toContainText("2 of 3 watchlist stocks");
    await expect(page.locator("#dailyBriefSources")).toContainText("Partial coverage · 2/3 watchlist");
    await expect(page.locator("#moverSymbol")).toHaveValue("AAPL");
    await page.locator("#moverSymbol").press("End");
    await expect(page.locator("#moverSymbol")).toHaveValue("TSLA");
    await expect(page.locator("#moverSymbol")).toBeFocused();
    await expect(page.locator("[data-mover-unavailable]")).toContainText("No comparable quote for TSLA");
    await expect(page.locator("#moverDetail")).toBeHidden();
    await page.locator("[data-mover=NVDA]").click();
    await expect(page.locator("#moverOutlook")).toContainText("delayed feed");
    await expect(page.locator("#moverDetail")).toBeFocused();
    expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
});

test("an empty watchlist has a direct way to add a company and never shows default quotes",async({page})=>{
    await installFeeds(page);
    await visit(page);
    for (const symbol of ["TSLA","NVDA","AAPL"]) {
        await page.getByRole("button",{name:"Remove " + symbol + " from watchlist"}).click();
    }
    await expect(page.locator(".watchlist-item")).toHaveCount(0);
    await openUpdate(page);
    await page.locator("#briefSaved").click();
    await expect(page.locator("#dailyBriefSummary")).toContainText("Your watchlist is empty");
    await expect(page.locator("#moverPicker")).toBeHidden();
    await expect(page.locator(".breadth-track")).toHaveCount(0);
    await expect(page.locator("#dailyBriefMovers [data-mover]")).toHaveCount(0);
    await expect(page.locator("#moverDetail")).toBeHidden();
    await page.getByRole("button",{name:"Add a company in Markets"}).click();
    await expect(page.locator("#marketSearch")).toBeFocused();
    expect(await page.evaluate(()=>account.watchlist)).toEqual([]);
});

test("Trending shares the saved list with Daily Market Update and sorts locally without ranking missing history",async({page})=>{
    let requests = 0;
    const response = quotes(closedTime);
    const incomplete = response.quotes.find(q=>q.symbol === "AAPL");
    incomplete.observed30m = null;
    incomplete.historyReason = "gaps";
    await page.setViewportSize({width:390,height:844});
    await installFeeds(page,closedTime);
    await page.route("**/api/trending-stocks",route=>{
        requests++;
        return route.fulfill({json:response});
    });
    await visit(page,"trending");
    await expect(page.locator(".trend-row")).toHaveCount(12);
    const first = page.locator(".trend-row").first();
    await expect(first).toContainText("AAPL");
    await expect(first.locator(".trend-window")).toContainText("Unavailable");
    await expect(first.locator(".trend-window")).toContainText("History gaps");
    await expect(page.locator(".trend-window svg")).toHaveCount(11);
    await page.locator("#trendSaved").click();
    await expect(page.locator(".trend-row")).toHaveCount(3);
    const sort = page.getByRole("combobox",{name:"Sort by"});
    await sort.selectOption("day-down");
    await expect(first).toContainText("NVDA");
    await sort.selectOption("half-up");
    await expect(page.locator("#shortSort")).toHaveText("30m ↓");
    await expect(first).toContainText("TSLA");
    await expect(first).toContainText("Historical");
    await expect(page.locator(".trend-row").last()).toContainText("AAPL");
    await expect(page.locator("#trendingSymbolsStatus")).toContainText("2 with 30-minute history");
    expect(requests).toBe(1);
    await page.getByRole("button",{name:/Daily (market )?update/}).click();
    await expect(page.locator("#briefSaved")).toHaveAttribute("aria-pressed","true");
    await expect(page.locator("#moverDetail")).toContainText("AAPL");
    await expect(page.locator(".missing-window")).toContainText("minute series has gaps");
    await expect(page.locator(".mover-outlook")).toContainText("session is closed");
    await page.locator("#briefAll").click();
    await page.locator("#viewMoreQuotes").click();
    await expect(page.locator("#trendSaved")).toHaveAttribute("aria-pressed","false");
    await expect(page.locator(".trend-row")).toHaveCount(12);
    await expect(sort).toHaveValue("half-up");
    expect(await page.locator(".quotes-card").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
    await first.click();
    await expect(page.locator("#marketQuoteReference")).toContainText("TSLA");
});

test("the two breadth windows compare the same companies and open an opposite move directly",async({page})=>{
    const response = quotes(closedTime);
    const apple = response.quotes.find(q=>q.symbol === "AAPL");
    apple.observed30m.changes[30] = -1.25;
    const nvda = response.quotes.find(q=>q.symbol === "NVDA");
    nvda.observed30m.changes[30] = 0.01;
    response.quotes.find(q=>q.symbol === "JPM").observed30m = null;
    await installFeeds(page,closedTime);
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:response}));
    await page.setViewportSize({width:320,height:720});
    await visit(page);
    await openUpdate(page);
    const windows = page.locator("#dailyBriefWindows");
    await windows.locator("summary").click();
    await expect(windows).toContainText("11 of 12 tracked companies");
    await expect(windows).toContainText("12:30 PM EST to 1:00 PM EST");
    await page.locator("#briefSaved").click();
    await expect(windows).toContainText("3 of 3 watchlist companies");
    await expect(windows).toContainText("2 up, 0 flat, 1 down");
    await expect(windows.locator("button")).toHaveCount(2);
    await expect(windows.locator("[data-compare=NVDA]")).toContainText("30 min +0.01%");
    expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
    await windows.locator("[data-compare=NVDA]").press("Enter");
    await expect(page.locator("#moverDetail")).toBeFocused();
    await expect(page.locator("#moverSymbol")).toHaveValue("NVDA");
    await expect(page.locator("#moverComparison")).toContainText("+0.01% against its daily loss");
    await expect(page.locator("#moverDetail")).toContainText("regular session is closed");
});

test("the session label, skyline and next open change together on an early close with no automatic quote calls",async({page})=>{
    let apiRequests = 0;
    page.on("request",req=>{if (new URL(req.url()).pathname.startsWith("/api/")) apiRequests++;});
    await page.clock.setFixedTime(new Date("2026-12-24T14:29:59Z"));
    await visit(page);
    const session = page.locator("#homeSession");
    async function expectSkyline(scene) {
        const cover = page.locator(".daily-cover");
        const path = "/images/manhattan-" + scene + ".webp";
        const source = await cover.evaluate(e=>getComputedStyle(e,"::before").backgroundImage);
        expect(source).toBe('url("' + new URL(path,page.url()).href + '")');
        const width = await page.evaluate(async path=>{
            const photo = new Image();
            photo.src = path;
            await photo.decode();
            return photo.naturalWidth;
        },path);
        expect(width).toBeGreaterThanOrEqual(1232);
    }
    await expect(session).toHaveText("US market closed");
    await expectSkyline("dawn");
    await page.clock.setFixedTime(new Date("2026-12-24T14:30:01Z"));
    await expect(session).toHaveText("US market open");
    await expect(page.locator("#homeSessionNote")).toContainText("closes early at 1:00 PM EST");
    await expectSkyline("day");
    await page.clock.setFixedTime(new Date("2026-12-24T18:00:01Z"));
    await expect(session).toHaveText("US market closed");
    await expect(page.locator("#homeSessionNote")).toContainText("Mon, Dec 28 at 9:30 AM EST");
    await expectSkyline("night");
    expect(apiRequests).toBe(0);
});

test("issuer and schedule downloads are local calendar files without portfolio or feed data",async({page})=>{
    const {readFile} = require("node:fs/promises");
    await installFeeds(page,closedTime);
    await visit(page);
    await openUpdate(page);
    await page.locator("[data-mover=NFLX]").click();
    await expect(page.locator("#moverNews a").first()).toBeVisible();
    const requests = [];
    page.on("request",req=>{if (/^https?:/.test(req.url())) requests.push(req.url());});
    async function download(target) {
        const result = page.waitForEvent("download");
        await target.click();
        const file = await result;
        expect(file.suggestedFilename()).toMatch(/^TurboStocks-.+\.ics$/);
        return (await readFile(await file.path(),"utf8")).replaceAll("\r\n ","");
    }
    const calendar = await download(page.getByRole("button",{name:"Download NFLX date (.ics)"}));
    expect(calendar).toContain("DTSTART:20270121T214500Z");
    expect(calendar).toContain("URL:https://ir.netflix.net/");
    expect(calendar).not.toMatch(/exchange\.example|\$105|portfolio|cash/i);
    await expect(page.locator("#moverDetail .calendar-export [role=status]")).toContainText("Calendar file prepared");
    const dates = await download(page.getByRole("button",{name:"Download all dates (.ics)"}));
    expect(dates).toContain("DTSTART;VALUE=DATE:20261231");
    expect(dates).toContain("DTSTART:20261228T153000Z");
    expect(dates).toContain("SUMMARY:NFLX earnings interview");
    expect(requests).toEqual([]);
    expect(await page.evaluate(()=>account.history.length)).toBe(0);
});

test("a calendar marker points to a specific observed minute and leaves a missing price blank",async({page})=>{
    await page.setViewportSize({width:320,height:680});
    const now = Date.parse("2026-12-28T15:43:51Z");
    await installFeeds(page,now);
    const data = quotes(now);
    const first = data.quotes.find(q=>q.symbol === "AAPL");
    first.observed30m.changes[17] = null;
    first.estimate30m.sampleBars = 30;
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:data}));
    await visit(page);
    await openUpdate(page);
    const chart = page.locator(".market-trace");
    await expect(chart.locator(".trace-event a")).toHaveAttribute("href","https://www.dallasfed.org/research/surveys/tmos");
    await expect(chart).toContainText("Timing alone cannot establish");
    await expect(page.locator(".mover-outlook .window-risk")).toHaveCount(0);
    const button = chart.getByRole("button",{name:/Inspect 10:30 AM EST/});
    await button.focus();
    await page.keyboard.press("Enter");
    const slider = chart.getByRole("slider");
    await expect(slider).toBeFocused();
    await expect(slider).toHaveValue("17");
    await expect(slider).toHaveAttribute("aria-valuetext",/No observation.*Scheduled.*Texas manufacturing/);
    // WebKit can send a passive pointermove after the focused chart scrolls
    // into view. The selected release must stay put until the user acts.
    await slider.dispatchEvent("pointermove",{pointerType:"mouse",buttons:0,clientX:50});
    await expect(slider).toHaveValue("17");
    await expect(chart.locator(".trace-cursor i")).toBeHidden();
    await page.keyboard.press("ArrowRight");
    await expect(slider).not.toHaveAttribute("aria-valuetext",/Scheduled/);
    await expect(chart.locator(".trace-cursor i")).toBeVisible();
    expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
});

test("keyboard company browsing keeps focus and only looks up the final selection on phones",async({page})=>{
    await page.setViewportSize({width:360,height:740});
    await installFeeds(page);
    const lookups=[];
    page.on("request",req=>{
        const url = new URL(req.url());
        if (url.pathname === "/api/search" && url.searchParams.get("symbol")) lookups.push(url.searchParams.get("symbol"));
    });
    await visit(page);
    await openUpdate(page);
    const picker = page.getByRole("combobox",{name:"Inspect company"});
    await expect(picker).toHaveValue("AAPL");
    await picker.focus();
    await page.keyboard.press("ArrowDown");
    await expect(picker).toHaveValue("AMD");
    await expect(page.locator("#moverNews")).toContainText("Press Enter or Tab");
    // A reader may pause on an intermediate name before moving again.
    await page.waitForTimeout(420);
    expect(lookups).toEqual([]);
    await page.keyboard.press("ArrowDown");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveValue("AMZN");
    await page.keyboard.press("Tab");
    const link = page.getByRole("button",{name:"Recap for AMZN"});
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#moverDetail")).toBeFocused();
    await expect(page.locator("#moverNews")).toContainText("AMZN report");
    expect(lookups).toEqual(["AMZN"]);
});

test("indexes load only on demand, distinguish points from dollars and stay outside the mover list",async({page})=>{
    await page.setViewportSize({width:320,height:720});
    await installFeeds(page,closedTime);
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:{...quotes(closedTime),indexLookup:true}}));
    let called=0;
    const point={symbol:"^GSPC",level:5010,previousLevel:5000,marketTime:"2026-12-24T18:41:06Z",delayMinutes:15};
    await page.route("**/api/market-indices",route=>{
        called++;
        if (called>1) return route.fulfill({status:502,json:{code:"provider_wait",retryAfterSeconds:126}});
        return route.fulfill({json:{source:"Example index provider",sourceUrl:"https://index.example.test/",
            fetchedAt:new Date(closedTime).toISOString(),indices:[point,{...point,symbol:"^IXIC",level:4900,marketTime:"2026-12-23T21:03:00Z"}]}});
    });
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSummary")).toContainText("12 of 12");
    const indices=page.locator("#dailyBriefIndices");
    const summary=indices.locator("summary");
    expect(called).toBe(0);
    await summary.press("Enter");
    await expect(indices).toContainText("Historical · timestamp after close");
    await expect(indices).toContainText("1 of 3 indexes");
    await expect(indices).toContainText("5,010.00");
    await expect(indices).toContainText("15 min delay");
    await expect(indices).toContainText("+10.00 pts (+0.20%)");
    await expect(indices).toContainText("Dec 24, 2026, 1:41 PM EST");
    await expect(indices).toContainText("Level unavailable");
    await expect(indices).not.toContainText("$");
    await expect(indices).not.toContainText("4,900");
    await expect(indices.getByRole("link",{name:"Example index provider"})).toHaveAttribute("href","https://index.example.test/");
    await summary.click();
    await summary.click();
    await page.locator("#briefSaved").click();
    await expect(page.locator("#dailyBriefSummary")).toContainText("3 of 3 watchlist");
    await expect(indices).toContainText("1 of 3 indexes");
    await expect(page.locator("#dailyBriefMovers")).not.toContainText("S&P");
    expect(called).toBe(1);
    expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
    await page.locator("#dailyBriefRefresh").click();
    await expect(indices).toContainText("index provider is unavailable. Retry in about 3 minutes.");
    await expect(indices).not.toContainText("5,010");
    await expect(page.locator("#dailyBriefMovers .mover-row")).toHaveCount(3);
    await expect(indices.getByRole("link",{name:"US indexes on TradingView"})).toBeVisible();
    expect(called).toBe(2);
});

test("embedded licensed indexes age independently and cannot trigger a second upstream",async({page})=>{
    const now=openTime;
    let extra=0;
    await installFeeds(page,now);
    await page.route("**/api/market-indices",route=>{extra++;return route.abort();});
    const level={symbol:"^DJI",level:39990,previousLevel:40000,marketTime:new Date(now-298000).toISOString(),delayMinutes:0};
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:{...quotes(now),indices:[level]}}));
    await visit(page);
    await openUpdate(page);
    await page.locator("#dailyBriefIndices summary").click();
    const rows=page.locator(".index-levels");
    await expect(rows).toContainText("Dow Jones Industrial Average");
    await expect(rows).toContainText("−10.00 pts");
    await page.clock.setFixedTime(new Date(now+3000));
    await expect(rows).toContainText("Level unavailable");
    await expect(rows).not.toContainText("39,990.00");
    await expect(page.locator("#moverDetail .scenario-grid")).toBeVisible();
    expect(extra).toBe(0);
});
