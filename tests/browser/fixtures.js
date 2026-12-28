"use strict";
const {test:base,expect} = require("@playwright/test");
const {readQuote,quoteResponse,SYMBOLS} = require("../../market-data");
const {session} = require("../../public/market-clock");

// Synthetic data exists only in test contexts. The local test server has all
// external data disabled, and browser requests to third parties are blocked.
const openTime = Date.parse("2026-12-23T16:45:32Z");
const closedTime = Date.parse("2026-12-27T17:00:00Z");
const prices = [160,394,145,210,247,191,275,630,105,332,108,295];
const changes = [3.22,0.91,-2.74,-1.81,2.01,-.19,0,1.57,-1.22,.33,-.81,.16];
function quotes(now = openTime) {
    const calendar = session(now);
    const time = calendar.isOpen ? now : calendar.lastCloseAt;
    const data = Array.from(SYMBOLS.keys(), (symbol, i) => {
        const price = prices[i];
        const timestamp = Array.from({length:31}, (_,j) => Math.floor(time/60000)*60 - (30-j)*60);
        timestamp[30] = time/1000;
        const close = timestamp.map((_,j) => price * (1 + (j-30)*changes[i]*.00015 + Math.sin(j/2)*.002));
        close[30] = price;
        return readQuote(symbol, {
            meta:{symbol, currency:"USD", regularMarketTime:time/1000, regularMarketPrice:price,
                exchangeDataDelayedBy:0, chartPreviousClose:price / (1 + changes[i]/100),
                regularMarketDayLow:price*.961, regularMarketDayHigh:price*1.019,
                regularMarketVolume:18002234+i*3655,dataGranularity:"1m"},
            timestamp, indicators:{quote:[{close}]}
        },now);
    });
    return quoteResponse({
        source:"Test exchange · synthetic quotes", sourceUrl:"https://exchange.example.test/",
        fetchedAt:new Date(now).toISOString(), expectedSymbols:12, quotes:data
    },now);
}
function reports(now = openTime, symbol = "") {
    const titles = symbol ? [symbol + " report on the latest quarter"] : [
        "Apple releases its quarterly financial statements",
        "US stocks trade mixed as investors review the economic calendar",
        "Tesla outlines production targets for the next quarter",
        "Broadcom sets a date for its annual meeting"
    ];
    return {source:"Test news feed", fetchedAt:new Date(now).toISOString(),
        articles:titles.map((title,i)=>({
            title,publisher:"Example Financial Review",
            publishedAt:new Date(now-3600000*(i+1)).toISOString(),
            link:"https://publisher.example.test/" + (symbol || "markets") + "/" + i
        }))};
}
async function installFeeds(page, now = openTime) {
    await page.clock.setFixedTime(new Date(now));
    await page.route("**/api/trending-stocks", route=>route.fulfill({json:quotes(now)}));
    await page.route("**/api/search?*", route=> {
        const symbol = new URL(route.request().url()).searchParams.get("symbol");
        return route.fulfill({json:reports(now,symbol)});
    });
}
async function visit(page, hash = "home") {
    await page.goto("/#" + hash);
    await expect(page.locator("body")).not.toHaveAttribute("inert","");
    await expect(page.locator("#" + hash + "-page")).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
}
async function openUpdate(page) {
    await page.locator("#home-page").getByRole("button",{name:"Open update"}).click();
    await expect(page.locator("#dailyBriefModal")).toBeVisible();
}
const test = base.extend({
    page:async({page,baseURL},use)=>{
        const errors = [];
        page.on("pageerror",error=>errors.push(error.message));
        await page.route("**/*",route=>new URL(route.request().url()).origin === baseURL
            ? route.continue() : route.abort());
        await use(page);
        expect(errors).toEqual([]);
    }
});
module.exports = {test,expect,visit,openUpdate,installFeeds,quotes,reports,openTime,closedTime};
