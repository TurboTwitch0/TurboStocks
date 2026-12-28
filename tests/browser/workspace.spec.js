"use strict";

const {test,expect,visit,installFeeds,openUpdate} = require("./fixtures");

async function seedLegacyStorage(page,records) {
    // Same isolated test origin, before WorkspaceAuthority gets a chance to migrate.
    await page.goto("/health");
    await page.evaluate(values=>{
        for (const [key,value] of Object.entries(values)) localStorage.setItem(key,value);
    },records);
}
async function exportBackup(page,buttonName) {
    const file = page.waitForEvent("download");
    await page.getByRole("button",{name:buttonName}).click();
    const download = await file;
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    await download.delete();
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

test("legacy saved holdings, watchlist, lessons and theme survive a market update, reload and export",async({page})=>{
    const portfolio = {
        cash:99936.25, positions:{AAPL:{shares:.25,averagePrice:255}}, watchlist:["JPM","NVDA"],
        history:[{side:"BUY",symbol:"AAPL",shares:.25,price:255,total:63.75,fees:0,
            source:"Fixed educational sample",timestamp:"2026-08-24T18:00:00Z"}]
    };
    const records = {
        novaGuestAccount:JSON.stringify(portfolio),
        novaGuestLessons:JSON.stringify({stocks101:{completed:true,score:1}}),
        novaTheme:"light"
    };
    await seedLegacyStorage(page,records);
    await installFeeds(page);
    await visit(page);
    await expect(page.locator("body")).toHaveClass(/light/);
    await expect(page.locator("#homeBuyingPower")).toHaveText("$99,936.25");
    await expect(page.locator(".watchlist-detail strong")).toHaveText(["JPM","NVDA"]);
    await expect(page.locator("#learnProgressText")).toHaveText("5%");
    await openUpdate(page);
    await expect(page.locator(".scenario-grid")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator('#mainNav [data-page="portfolio"]').click();
    await page.reload();
    await expect(page.locator("#buyingPower")).toHaveText("$99,936.25");
    await expect(page.locator("#investedValue")).toHaveText("$63.75");
    await expect(page.locator("#tradeHistory")).toContainText("0.25 shares");
    const payload = await exportBackup(page,"Export browser backup");
    expect(payload.formatVersion).toBe(1);
    expect(payload.data).toMatchObject(records);
    expect(JSON.stringify(payload)).not.toContain("Test exchange");
    expect(await page.evaluate(()=>localStorage.getItem("novaGuestAccount"))).toBe(records.novaGuestAccount);
});

test("a damaged portfolio stays recoverable without fabricated balances or trades",async({page})=>{
    const raw = '{"account":{"cash":-1,"positions":{},"history":[],"watchlist":[]}}';
    await seedLegacyStorage(page,{turboGuestStateV2:raw});
    await visit(page);
    await expect(page.locator("#homeAccountValue")).toHaveText("Unavailable");
    await expect(page.locator("#homeWatchlist")).toContainText("unavailable");
    await page.locator('#mainNav [data-page="markets"]').click();
    await expect(page.getByRole("button",{name:"Set up paper buy"})).toBeDisabled();
    await page.locator('#mainNav [data-page="portfolio"]').click();
    await expect(page.locator("#paperRecovery")).toBeVisible();
    await expect(page.locator("#paperOrderForm")).toBeHidden();
    await expect(page.locator("#portfolioValue")).toHaveText("—");
    const payload = await exportBackup(page,"Export a recovery backup");
    expect(payload.data.turboGuestStateV2).toBe(raw);
    await page.locator('#mainNav [data-page="ai"]').click();
    await page.getByRole("button",{name:"Review my paper portfolio"}).click();
    await expect(page.locator("#chat")).toContainText("could not be read");
    await expect(page.locator("#chat")).not.toContainText("$100,000");
    await page.reload();
    expect(await page.evaluate(()=>window.workspaceAuthority.read("turboGuestStateV2"))).toBe(raw);
});
