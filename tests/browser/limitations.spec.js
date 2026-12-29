"use strict";
const {test,expect,visit,openUpdate,installFeeds,quotes,openTime} = require("./fixtures");
const {readQuote,quoteResponse} = require("../../market-data");
const {AxeBuilder} = require("@axe-core/playwright");

const now = Date.parse("2026-12-29T17:00:37Z");
function series(gaps) {
    const timestamp = Array.from({length:151},(_,i)=>Math.floor(now/60000)*60-(150-i)*60);
    timestamp[150] += 37;
    const close = timestamp.map((_,i)=>120+i*.02+Math.sin(i/3)*.4);
    if (gaps) for (const slot of [122,123,145]) close[slot] = null;
    const quote = readQuote("AAPL",{
        meta:{symbol:"AAPL",currency:"USD",chartPreviousClose:120,
            regularMarketTime:now/1000,regularMarketPrice:close.at(-1),dataGranularity:"1m"},
        timestamp,indicators:{quote:[{close}]}
    },now);
    return quoteResponse({...quotes(now),quotes:[quote]},now);
}

test("the review table fits a narrow phone, survives keyboard navigation and expires with the case",async({page})=>{
    await page.setViewportSize({width:320,height:720});
    await installFeeds(page,now);
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:series(false)}));
    await visit(page);
    await openUpdate(page);
    const review = page.locator(".case-review");
    await review.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(review.locator("tbody tr th")).toHaveText(["10:30 AM EST","11:00 AM EST","11:30 AM EST"]);
    await expect(review.locator("dd")).toHaveCount(2);
    await expect(review).toContainText("cannot establish predictive accuracy");
    await page.evaluate(()=>MarketDesk.tick(true));
    await expect(review.locator("summary")).toBeFocused();
    expect(await page.locator("#dailyBriefBody").evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const audit = await new AxeBuilder({page}).include("#moverOutlook").analyze();
    expect(audit.violations.map(v=>v.id)).toEqual([]);
    await page.clock.setFixedTime(new Date(now+301000));
    await page.evaluate(()=>MarketDesk.tick(true));
    await expect(review).toHaveCount(0);
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await expect(page.locator("#dailyBriefMovers")).toContainText("expired");
});

test("missing minute samples remain visible as gaps without a scenario or 30-minute ranking",async({page})=>{
    await installFeeds(page,now);
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:series(true)}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#traceNote")).toContainText("28 of 31 observations");
    await expect(page.locator(".market-trace")).toContainText("Partial history");
    const input = page.locator(".trace-plot input");
    await input.focus();
    await page.keyboard.press("End");
    for (let i=0;i<5;i++) await page.keyboard.press("ArrowLeft");
    await expect(input).toHaveAttribute("aria-valuetext",/No observation/);
    await expect(page.locator(".trace-cursor i")).toBeHidden();
    await expect(page.locator("#moverOutlook")).toContainText("series has gaps");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await page.locator("#viewMoreQuotes").click();
    await expect(page.locator(".trend-window")).toContainText("History gaps");
    await expect(page.locator(".trend-window svg")).toHaveCount(0);
});

test("an unconfigured service offers on-demand provider tools and preserves the company into News",async({page})=>{
    await page.setViewportSize({width:390,height:844});
    await installFeeds(page);
    let requests = 0;
    await page.route("https://s3.tradingview.com/**",route=>{requests++;return route.abort();});
    await page.route("**/api/trending-stocks",route=>route.fulfill({status:503,json:{code:"unconfigured"}}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSummary")).toContainText("licensed");
    expect(requests).toBe(0);
    const panel = page.locator("#briefProvider");
    await panel.locator("summary").focus();
    await page.keyboard.press("Enter");
    const retry = panel.getByRole("button",{name:"Retry"});
    await expect(retry).toBeVisible();
    await expect(panel.getByRole("link",{name:/US markets/})).toHaveAttribute("href","https://www.tradingview.com/markets/stocks-usa/");
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect.poll(()=>requests).toBe(2);
    await expect(retry).toBeFocused();
    await panel.locator("summary").click();
    await expect(page.locator("#briefQuoteWidget")).toBeEmpty();
    await page.locator("#moverSymbol").selectOption("NFLX");
    const missing = page.locator("[data-mover-unavailable]");
    await expect(missing.getByRole("link",{name:/chart/})).toHaveAttribute("href",/NASDAQ%3ANFLX/);
    await expect(missing.getByRole("link",{name:/SEC/})).toHaveAttribute("href",/www.sec.gov/);
    await missing.getByRole("button",{name:/NFLX news/}).click();
    await expect(page.locator("#newsSymbol")).toHaveValue("NFLX");
    await expect(page.locator("#newsHeadlines")).toContainText("NFLX report");
    await page.locator("#mobileMoreButton").click();
    await page.locator('#mobileMoreMenu [data-page="trending"]').click();
    await page.locator("[data-provider-quotes]").click();
    await expect(page.locator("#providerQuotesTitle")).toBeFocused();
});

test("a reported halt excludes the symbol and an expired check suppresses the other outlooks",async({page})=>{
    await installFeeds(page);
    const data = quotes();
    data.tradingChecks = [{via:"nasdaq",asOf:new Date(openTime).toISOString(),
        market:"scheduled",halted:["AAPL"],recovering:[]}];
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:data}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSchedule")).toContainText("Halt reported for AAPL");
    await expect(page.locator("#dailyBriefSchedule a").last()).toHaveAttribute("href",/nasdaqtrader.com/);
    await expect(page.locator("#dailyBriefSummary")).toContainText("11 of 12");
    await expect(page.locator('[data-mover="AAPL"]')).toHaveCount(0);
    await expect(page.locator(".scenario-grid")).toBeVisible();
    await page.clock.setFixedTime(new Date(openTime+181000));
    await page.evaluate(()=>MarketDesk.tick(true));
    await expect(page.locator("#moverOutlook")).toContainText("status check is missing or out of date");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await page.locator("#moverSymbol").selectOption("AAPL");
    await expect(page.locator("[data-mover-unavailable]")).toContainText("trading halt");
    await expect(page.locator("#dailyBriefSchedule")).toContainText("Refresh to verify");
});

test("market-wide closure supersedes scheduled trading hours across the desk",async({page})=>{
    await installFeeds(page);
    const data = quotes();
    data.tradingChecks = [{via:"feed",market:"closed",asOf:new Date(openTime).toISOString(),halted:[],recovering:[]}];
    await page.route("**/api/trending-stocks",route=>route.fulfill({json:data}));
    await visit(page);
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSession")).toHaveText("Market closure reported");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    await expect(page.locator(".mover-row")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#homeSession")).toHaveText("Market closure reported");
    await page.locator('[data-page="trending"]:visible').first().click();
    await expect(page.locator("#trendingSession")).toContainText("Market closure reported");
    await expect(page.locator(".trend-row").first()).toContainText("Closure reported");
});
