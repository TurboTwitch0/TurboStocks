"use strict";
const {test,expect,visit,openUpdate} = require("./fixtures");

test.use({serviceWorkers:"allow"});
test("an offline reload keeps saved journal work and the study shell, with no cached API prices",async({page,context})=>{
    await visit(page,"portfolio");
    await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.state === "activated");
    await page.locator("#journalNew").click();
    await page.locator("#journalQuestion").fill("An offline study");
    await page.locator("#journalPlan").fill("This is a local test entry.");
    await page.locator("#journalSave").click();
    await expect(page.locator("#journalStatus")).toContainText("entry saved");
    await context.setOffline(true);
    // With networking disabled there can be no third-party requests. Remove
    // test interception, which can bypass the service worker in Firefox.
    await page.unrouteAll();
    await page.reload();
    await expect(page.locator("#journalList")).toContainText("An offline study");
    await expect(page.locator("#connectionStatus")).toBeVisible();
    await page.locator('#mainNav [data-page="home"]').click();
    await openUpdate(page);
    await expect(page.locator("#dailyBriefSummary")).toContainText("offline");
    await expect(page.locator(".scenario-grid")).toHaveCount(0);
    const paths = await page.evaluate(async()=>{
        const keys = await caches.keys();
        const cache = await caches.open(keys.find(k=>k.startsWith("turbo-shell-")));
        return (await cache.keys()).map(r=>new URL(r.url).pathname);
    });
    expect(paths).toEqual(expect.arrayContaining(["/","/market-clock.js","/briefing.js","/vendor/dm-sans.woff2",
        "/images/manhattan-night.webp","/images/manhattan-dawn.webp","/images/manhattan-day.webp"]));
    expect(paths.some(p=>p.startsWith("/api/"))).toBe(false);
});
