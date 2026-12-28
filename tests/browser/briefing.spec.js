"use strict";
const {test,expect,visit,openUpdate,installFeeds,quotes,reports,openTime,closedTime} = require("./fixtures");

test("an open update has comparable breadth, sourced recaps and expiring scenarios", async({page})=>{
    await installFeeds(page);
    await visit(page);
    await expect(page.locator("#homeSession")).toHaveText("US market open");
    const opener = page.getByRole("button",{name:"Open update"});
    await opener.focus();
    await page.keyboard.press("Enter");
    const update = page.getByRole("dialog",{name:"Daily Market Update"});
    await expect(update).toBeVisible();
    await expect(page.locator("#main-content")).toHaveAttribute("inert","");
    await expect(page.locator("#dailyBriefRefresh")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(update.getByRole("button",{name:"Done"})).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#dailyBriefRefresh")).toBeFocused();
    await expect(update.locator(".breadth-labels span")).toHaveText(["6 up","1 unchanged","5 down"]);
    await expect(update.locator("#dailyBriefSummary")).toContainText("12 of 12 tracked");
    await expect(update.locator("#dailyBriefSummary")).toContainText("11:45 AM EST");
    await expect(update.locator("#dailyBriefSummary a")).toHaveAttribute("href","https://exchange.example.test/");
    await expect(update.locator(".mover-row strong")).toHaveText(["AAPL","TSLA","META","NVDA","AMD","NFLX"]);
    await expect(update.locator("#moverNews")).toContainText("Example Financial Review via Test news feed");
    await expect(update.locator(".mover-news")).toContainText("cannot establish");
    await expect(update.locator("#moverDetail")).toContainText("$160.00");
    const range = update.getByRole("meter",{name:"AAPL price in the session range"});
    await expect(range).toHaveAttribute("aria-valuenow","160");
    await expect(range).toHaveAttribute("aria-valuetext","$160.00, low $153.76, high $163.04");
    await expect(update.locator("#moverDetail")).toContainText("$3.04 below session high");
    await expect(update.locator("#moverComparison")).toContainText("percentage points above the tracked median");
    await expect(update.locator(".mover-outlook")).toContainText("12:15 PM EST");
    await expect(update.locator(".scenario-grid strong")).toHaveText(["$161.20","$160.40","$159.60"]);
    await expect(update.locator(".scenario-grid b").first()).toHaveText("+$1.20 (+0.75%)");
    await update.locator(".estimate-method summary").click();
    await expect(update.locator(".estimate-method")).toContainText("31 one-minute observations");
    await expect(update.locator(".estimate-method")).toContainText("50%, 30% and 20%");
    await update.locator('[data-mover="NVDA"]').click();
    await expect(update.locator("#moverNews a")).toHaveAttribute("href","https://publisher.example.test/NVDA/0");
    await expect(update.locator(".mover-name")).toHaveText(/NVDA NVIDIA/);
    await expect(update.locator("#moverDetail")).toContainText("NVDA fell");
    const source = update.locator("#dailyBriefEvents a").first();
    await source.focus();
    await page.clock.setFixedTime(new Date(openTime+61000));
    await expect(source).toBeFocused();
    await page.clock.setFixedTime(new Date(openTime+301000));
    await expect(update.locator(".scenario-grid")).toHaveCount(0);
    await expect(update.locator(".mover-row")).toHaveCount(0);
    await expect(update.locator("#dailyBriefExcluded summary")).toContainText("12 excluded");
    await expect(source).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(update).toBeHidden();
    await expect(opener).toBeFocused();
});

test("a scheduled release inside the outlook has an attributed risk note",async({page})=>{
    await installFeeds(page,Date.parse("2026-12-30T18:45:00Z"));
    await visit(page);
    await openUpdate(page);
    const warning = page.locator(".mover-outlook .window-risk");
    await expect(warning).toContainText("FOMC meeting minutes");
    await expect(warning).toContainText("2:00 PM EST");
    await expect(warning.locator("a")).toHaveAttribute("href","https://www.federalreserve.gov/newsevents/2026-december.htm");
    await page.locator('[data-mover="NVDA"]').click();
    await expect(page.locator("#moverComparison")).toContainText("below the tracked median");
    await expect(page.locator(".scenario-grid")).toContainText("recent low");
});

test("expiring prices and reports preserve focus and never trigger background news lookups", async({page})=>{
    await installFeeds(page);
    const prices = quotes();
    const stock = prices.quotes.find(q=>q.symbol === "TSLA");
    stock.marketTime = new Date(openTime - 250000).toISOString();
    stock.estimate30m = null;
    const feed = reports();
    feed.articles[0].publishedAt = new Date(openTime - 5*86400000 + 30000).toISOString();
    let requests = 0;
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:prices}));
    await page.route("**/api/search?*",route=>{
        requests++;
        return route.fulfill({json:feed});
    });
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#moverNews a")).toContainText("Apple");
    const method = page.locator(".estimate-method summary");
    await method.click();
    await expect(method).toBeFocused();
    await page.clock.setFixedTime(new Date(openTime + 61000));
    await expect(page.locator('[data-mover="TSLA"]')).toHaveCount(0);
    await expect(page.locator("#dailyBriefNews")).not.toContainText("Apple");
    await expect(page.locator("#moverNews")).toContainText("over five days old");
    await expect(page.locator(".estimate-method")).toHaveAttribute("open","");
    await expect(method).toBeFocused();
    expect(requests).toBe(1);
    await page.clock.setFixedTime(new Date(openTime + 301000));
    await expect(page.locator("#moversHeading")).toBeFocused();
    await expect(page.locator("#moverSelection")).toContainText("expired");
    await expect(page.locator("#moverDetail")).toBeHidden();
    expect(requests).toBe(1);
});

test("closed market dates, last session quotes and a mobile handoff to the same symbol", async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await installFeeds(page,closedTime);
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSession")).toHaveText("US market closed");
    await expect(page.locator("#dailyBriefSummary")).toContainText("Historical");
    await expect(page.locator("#dailyBriefSummary")).toContainText("Dec 24, 2026, 1:00 PM EST");
    await expect(page.locator("#dailyBriefSchedule")).toContainText("Mon, Dec 28 at 9:30 AM EST");
    await expect(page.locator("#dailyBriefEvents a").first()).toHaveAttribute("href","https://www.census.gov/econ/indicators/release_schedule.html");
    await page.locator("#dailyBriefEvents summary").click();
    await expect(page.locator("#dailyBriefEvents").getByText("JPM earnings call")).toBeVisible();
    await expect(page.locator("#dailyBriefEvents").getByText("NFLX earnings interview")).toBeVisible();
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await page.locator('[data-mover="AMD"]').click();
    await expect(page.locator("#moverDetail")).toBeFocused();
    await expect(page.locator("#moverDetail")).toContainText("regular session is closed");
    await expect(page.locator("#moverOutlook")).toContainText("Dec 28, 2026, 10:00 AM EST");
    await expect(page.locator("#moverOutlook")).toContainText("first regular trade with the last observation of $210.00");
    await expect(page.locator("#moverNews")).toContainText("AMD report");
    await expect(page.locator("#moverDetail .company-event")).toContainText("Jan 5, 2027, 1:00 PM EST");
    await expect(page.getByRole("link",{name:"AMD SEC filings"})).toHaveAttribute("href","https://www.sec.gov/edgar/browse/?CIK=2488");
    await expect(page.locator("#moverNews")).toContainText("Published after this quote was recorded");
    await page.locator('[data-brief-target="briefNewsTitle"]').click();
    await expect(page.locator("#briefNewsTitle")).toBeFocused();
    await expect(page.locator("#briefNewsTitle")).toBeInViewport();
    await page.locator('[data-brief-target="moversHeading"]').click();
    await expect(page.locator("#moversHeading")).toBeFocused();
    await page.getByRole("button",{name:"More news"}).click();
    await expect(page.locator("#dailyBriefModal")).toBeHidden();
    await expect(page.locator("#newsSymbol")).toHaveValue("AMD");
    await expect(page.locator("#newsCompanyEvent a")).toHaveAttribute("href","https://www.amd.com/en/corporate/events/ces.html");
    await expect(page.locator("#newsEvents")).not.toContainText("AMD at CES");
    await expect(page.locator("#newsHeadlines")).toContainText("AMD report");
    await expect(page.locator("#newsHeadlines a")).toHaveAttribute("rel","noopener noreferrer");
    await expect(page.locator("#newsPrimary a")).toHaveCount(2);
    await expect(page.getByRole("link",{name:"AMD SEC filings"})).toHaveAttribute("href","https://www.sec.gov/edgar/browse/?CIK=2488");
    await page.locator("#newsSymbol").selectOption("JPM");
    await expect(page.getByRole("link",{name:"JPM SEC filings"})).toHaveAttribute("href","https://www.sec.gov/edgar/browse/?CIK=19617");
    await page.locator("#newsSymbol").selectOption("");
    await expect(page.locator("#newsPrimary a")).toHaveCount(0);
});

test("a full window starts 30 minutes after the bell and skips a holiday after an early close",async({page})=>{
    const morning = Date.parse("2026-12-24T14:56:32Z");
    const afternoon = Date.parse("2026-12-24T17:47:35Z");
    let now = morning;
    await installFeeds(page,now);
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:quotes(now)}));
    await visit(page);
    await openUpdate(page);
    const outlook = page.locator("#moverOutlook");
    await expect(outlook).toContainText("first 30 minutes");
    await expect(outlook).toContainText("Dec 24, 2026, 10:00 AM EST");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await expect(page.locator("#dailyBriefRefresh")).toHaveAttribute("aria-disabled","false");
    now = afternoon;
    await page.clock.setFixedTime(new Date(now));
    await page.locator("#dailyBriefRefresh").click();
    await expect(outlook).toContainText("Fewer than 30 minutes");
    await expect(outlook).toContainText("Dec 28, 2026, 10:00 AM EST");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await expect(page.locator(".trace-plot")).toBeVisible();
});

test("a flat list still offers actual minute history without inventing a leader",async({page})=>{
    await installFeeds(page);
    const feed = quotes();
    feed.quotes = feed.quotes.filter(q=>q.symbol === "GOOGL");
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:feed}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator(".breadth-labels span")).toHaveText(["0 up","1 unchanged","0 down"]);
    await expect(page.locator("#dailyBriefMovers")).toContainText("All comparable symbols are unchanged");
    await expect(page.locator(".mover-groups")).toHaveCount(0);
    await expect(page.locator("#moverDetail")).toContainText("GOOGL was unchanged");
    await expect(page.locator(".trace-plot")).toBeVisible();
    await expect(page.locator(".scenario-grid")).toBeVisible();
});

test("refresh handles a slow quote feed, partial data, stale prices, throttling and recovery",async({page})=>{
    await installFeeds(page);
    const partial = quotes();
    partial.quotes = partial.quotes.slice(0,3);
    partial.quotes[0].delayMinutes=15;
    partial.quotes[1].marketTime=new Date(openTime-3600000).toISOString();
    partial.quotes[2].marketTime="";
    let resolve;
    const wait = new Promise(done=>resolve=done);
    let count = 0;
    await page.route("**/api/trending-stocks",async route=>{
        count++;
        if (count===1) {
            await wait;
            return route.fulfill({json:partial});
        }
        if (count===2) return route.fulfill({status:429});
        return route.fulfill({json:quotes()});
    });
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefNews a").first()).toBeVisible();
    await expect(page.locator("#dailyBriefRefresh")).toHaveAttribute("aria-disabled","true");
    await page.locator("#dailyBriefRefresh").evaluate(button=>button.click());
    resolve();
    await expect(page.locator("#dailyBriefRefresh")).toHaveAttribute("aria-disabled","false");
    expect(count).toBe(1);
    await expect(page.locator(".mover-row")).toHaveCount(1);
    await expect(page.locator("#dailyBriefSummary")).toContainText("15 min delay");
    await expect(page.locator(".mover-outlook")).toContainText("delayed feed");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await page.locator("#dailyBriefExcluded summary").click();
    await expect(page.locator("#dailyBriefExcluded")).toContainText("Stale");
    await expect(page.locator("#dailyBriefExcluded")).toContainText("Time unverified");
    await page.locator("#dailyBriefRefresh").click();
    await expect(page.locator("#dailyBriefSummary")).toContainText("Too many requests");
    await expect(page.locator("#moverDetail")).toBeHidden();
    await expect(page.locator("#dailyBriefNews a").first()).toBeVisible();
    await page.route("**/api/search?*",route=>route.fulfill({status:502}));
    await page.locator("#dailyBriefRefresh").click();
    await expect(page.locator(".scenario-grid")).toBeVisible();
    await expect(page.locator("#dailyBriefNews")).toContainText("news provider is unavailable");
    await expect(page.locator("#moverNews")).toContainText("news provider is unavailable");
    await expect(page.getByRole("link",{name:"AAPL investor relations"})).toHaveAttribute("href","https://investor.apple.com/");
});

test("a late report cannot cross into another mover or a different news filter",async({page})=>{
    await installFeeds(page);
    let release;
    const slow = new Promise(done=>release=done);
    await page.route("**/api/search?symbol=NVDA",async route=>{
        await slow;
        await route.fulfill({json:reports(openTime,"NVDA")});
    });
    await visit(page);
    await openUpdate(page);
    await page.locator('[data-mover="NVDA"]').click();
    await expect(page.locator("#moverNews")).toContainText("Checking dated reports for NVDA");
    await page.locator('[data-mover="AMD"]').click();
    await expect(page.locator("#moverNews a")).toContainText("AMD report");
    await page.getByRole("button",{name:"More news"}).click();
    await page.locator("#newsSymbol").selectOption("NVDA");
    await page.locator("#newsSymbol").selectOption("NFLX");
    await expect(page.locator("#newsHeadlines a")).toContainText("NFLX report");
    const received = page.waitForResponse("**/api/search?symbol=NVDA");
    release();
    await received;
    await expect(page.locator("#newsHeadlines a")).toContainText("NFLX report");
});

test("server-disabled state offers scheduled events and never passes off practice prices as quotes",async({page})=>{
    await page.clock.setFixedTime(new Date(closedTime));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSummary")).toContainText("disabled");
    await expect(page.locator("#dailyBriefMovers")).toContainText("No comparable movers");
    await expect(page.locator("#dailyBriefEvents a").first()).toBeVisible();
    await expect(page.locator("#dailyBriefNews a")).toHaveAttribute("href","https://www.nasdaq.com/news-and-insights");
    await page.keyboard.press("Escape");
    await page.locator("#marketView").click();
    await expect(page.locator("#watchStatus")).toContainText("disabled");
    await expect(page.locator("#homeWatchlist")).not.toContainText("$255");
    await page.locator("#practiceView").click();
    await expect(page.locator("#homeWatchlist")).toContainText("$255.00");
    await expect(page.locator("#watchStatus")).toContainText("Fixed sample");
});

test("a selected company outside the leaders stays in focus through News, the update and Markets",async({page})=>{
    await installFeeds(page);
    await visit(page,"news");
    await page.locator("#newsSymbol").selectOption("JPM");
    await page.locator("#news-page").getByRole("button",{name:"Daily update"}).click();
    await expect(page.locator(".mover-groups .mover-row")).toHaveCount(6);
    await expect(page.locator('.focused-quote [data-mover="JPM"]')).toHaveAttribute("aria-pressed","true");
    await expect(page.locator("#moverDetail .company-event")).toContainText("JPM earnings call");
    await expect(page.locator(".mover-news")).toContainText("Published during this session");
    await page.getByRole("button",{name:"Study JPM"}).click();
    await expect(page.locator("#chartSymbol")).toHaveText("NYSE:JPM");
    await expect(page.locator("#marketQuoteReference")).toContainText("JPM market quote · $295.00");
    await expect(page.locator("#stockDetail .sample-line")).toContainText("$310.00");
    await page.locator('[data-stock="GOOGL"]').click();
    await expect(page.locator("#marketQuoteReference")).toContainText("GOOGL market quote · $275.00");
    await page.locator("#markets-page").getByRole("button",{name:"Daily update"}).click();
    await expect(page.locator(".mover-name")).toContainText("GOOGL");
    await expect(page.locator("#moverDetail")).toContainText("unchanged from the previous close");
    await page.locator("#dailyBriefRefresh").click();
    await expect(page.locator(".mover-name")).toContainText("GOOGL");
    await expect(page.locator("#dailyBriefNews a").first()).toBeVisible();
});

test("long headlines and incomplete prices stay legible on a narrow screen and never render provider markup", async({page})=>{
    await page.setViewportSize({width:320,height:740});
    await installFeeds(page);
    const news = reports();
    const title = "Apple shares update <img src=x> " + "publication".repeat(17);
    news.articles[0].title = title;
    news.articles[0].publisher = "Wire".repeat(23);
    news.articles.push({...news.articles[0],title:"Apple report without a safe source",link:"javascript:void(0)"});
    const subset = quotes();
    subset.quotes = subset.quotes.slice(0,2);
    subset.quotes[1].marketTime = "";
    subset.source = "A & B <i>test</i> exchange";
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:subset}));
    await page.route("**/api/search?*",route=>route.fulfill({json:news}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#moverNews a")).toHaveText(title);
    await expect(page.locator("#dailyBriefSummary")).toContainText("A & B <i>test</i> exchange");
    await expect(page.locator("#dailyBriefNews")).not.toContainText("without a safe source");
    await expect(page.locator("#dailyBriefNews img, #dailyBriefSummary i")).toHaveCount(0);
    await expect(page.locator("#dailyBriefSummary")).toContainText("1 of 12 tracked");
    await page.locator("#dailyBriefExcluded summary").click();
    await page.locator(".estimate-method summary").click();
    expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
    await page.getByRole("button",{name:"More news"}).click();
    await expect(page.locator("#newsHeadlines a").first()).toHaveText(title);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});

test("a session headline is separate from a later report and an invalid day range stays hidden",async({page})=>{
    await page.setViewportSize({width:320,height:680});
    await installFeeds(page,closedTime);
    const data=quotes(closedTime);
    data.quotes[0].dayHigh=data.quotes[0].price-1;
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:data}));
    const feed=reports(closedTime);
    feed.articles.push({...feed.articles[0],title:"Apple reports quarterly revenue",publishedAt:"2026-12-24T17:20:00Z",
        link:"https://publisher.example.test/market-session"});
    await page.route("**/api/search?*",route=>route.fulfill({json:feed}));
    await visit(page);
    await openUpdate(page);
    const recap=page.locator("#moverNews");
    await expect(recap.locator("a")).toHaveCount(2);
    await expect(recap.locator("a").first()).toHaveAttribute("href","https://publisher.example.test/market-session");
    await expect(recap.locator(".report-timing")).toHaveText([
        "Published during this session.","Published after this quote was recorded."
    ]);
    await expect(recap.locator(".reading-prompt")).toContainText("reported results");
    await expect(page.locator("#moverDetail")).toContainText("Volume 18,002,234");
    await expect(page.getByRole("meter")).toHaveCount(0);
    await page.locator('[data-mover="TSLA"]').click();
    await expect(page.getByRole("meter",{name:"TSLA price in the session range"})).toBeVisible();
    expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
});


test("refresh keeps the chosen mover outside the leaders and expiry never silently switches company",async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await installFeeds(page);
    let count=0, newsLookups=0;
    await page.route("**/api/trending-stocks",route=>{
        const data=quotes();
        if (++count>1) {
            const q=data.quotes.find(item=>item.symbol==="TSLA");
            q.marketTime=new Date(openTime-250000).toISOString();
            q.previousPrice=q.price-.01;
            q.estimate30m=null;
        }
        return route.fulfill({json:data});
    });
    await page.route("**/api/search?*",route=>{
        const symbol=new URL(route.request().url()).searchParams.get("symbol")||"";
        if (symbol) newsLookups++;
        return route.fulfill({json:reports(openTime,symbol)});
    });
    await visit(page);
    await openUpdate(page);
    await page.locator('[data-mover="TSLA"]').click();
    await page.getByRole("button",{name:"Jump to TSLA outlook"}).click();
    await expect(page.locator("#moverOutlook")).toBeFocused();
    await expect(page.locator("#moverOutlook h4")).toBeInViewport();
    await page.locator("#dailyBriefRefresh").click();
    await expect(page.locator('.focused-quote [data-mover="TSLA"]')).toHaveAttribute("aria-pressed","true");
    await expect(page.locator(".mover-name")).toContainText("Tesla");
    await page.locator('[data-outlook]').focus();
    await page.clock.setFixedTime(new Date(openTime + 61000));
    await expect(page.locator("#moverDetail")).toBeHidden();
    await expect(page.locator("#moversHeading")).toBeFocused();
    await expect(page.locator("[data-mover-unavailable]")).toContainText("TSLA quote has expired");
    await expect(page.locator(".mover-row[aria-pressed=true]")).toHaveCount(0);
    expect(newsLookups).toBe(0);
    await page.locator('[data-mover="NVDA"]').click();
    await expect(page.locator("[data-mover-unavailable]")).toHaveCount(0);
    await expect(page.locator("#moverNews")).toContainText("NVDA report");
});


test.describe("phone with touch input",()=>{
    test.use({isMobile:process.env.PLAYWRIGHT_BROWSER !== "firefox",hasTouch:true,deviceScaleFactor:2,viewport:{width:375,height:812}});
    test("tap targets, the outlook and company context survive a rotation",async({page})=>{
        await installFeeds(page);
        await visit(page);
        await page.getByRole("button",{name:"Open update"}).tap();
        await page.locator('[data-mover="AMD"]').tap();
        await page.getByRole("button",{name:"Jump to AMD outlook"}).tap();
        await expect(page.locator("#moverOutlook h4")).toBeInViewport();
        await page.setViewportSize({width:812,height:375});
        await expect(page.locator("#dailyBriefModal")).toBeVisible();
        expect(await page.locator("#dailyBriefBody").evaluate(e=>e.scrollWidth-e.clientWidth)).toBe(0);
        await page.locator(".estimate-method summary").tap();
        await expect(page.locator(".estimate-method")).toHaveAttribute("open","");
        await page.setViewportSize({width:375,height:812});
        await page.getByRole("button",{name:"More news"}).tap();
        await expect(page.locator("#newsSymbol")).toHaveValue("AMD");
        await expect(page.locator("#newsHeadlines")).toContainText("AMD report");
        await page.locator("#mobileMoreButton").tap();
        await page.locator('#mobileMoreMenu [data-page="trending"]').tap();
        await page.locator('.trend-row[data-ticker="MSFT"]').tap();
        await expect(page.locator("#stockDetail")).toContainText("Microsoft");
        await expect(page.locator("#marketQuoteReference")).toContainText("$394.00");
        await expect(page.locator("#stockDetail .sample-line")).toContainText("$510.00");
    });
});
