"use strict";
const {AxeBuilder} = require("@axe-core/playwright");
const {test,expect,visit,openUpdate,installFeeds,quotes} = require("./fixtures");

const sizes = [{width:1440,height:950},{width:390,height:844}];
for (const size of sizes) {
    test("headings, labels, contrast and keyboard targets at " + size.width + "px",async ({page})=>{
        test.setTimeout(120000);
        await page.setViewportSize(size);
        const now = Date.parse("2026-12-28T15:43:51Z");
        await installFeeds(page,now);
        const indices = ["^GSPC","^IXIC","^DJI"].map((symbol,i)=>({
            symbol,level:1200+i,previousLevel:1201,marketTime:new Date(now).toISOString(),delayMinutes:0
        }));
        await page.route("**/api/trending-stocks",r=>r.fulfill({json:{...quotes(now),indices}}));
        await visit(page);
        if (size.width < 760) await page.getByRole("button",{name:"Toggle light and dark theme"}).click();
        const violations = [];
        for (const name of ["home","brief","markets","trending","portfolio","learn","news","ai","other","community","copyright"]) {
            if (name === "brief") {
                await openUpdate(page);
                await expect(page.locator("#moverDetail")).toBeVisible();
                await page.locator("#dailyBriefWindows summary").click();
                await page.locator("#dailyBriefIndices summary").click();
                await expect(page.locator(".index-levels")).toBeVisible();
                await expect(page.locator(".trace-event")).toBeVisible();
                await page.locator(".estimate-method summary").click();
            } else if (name !== "home") {
                await page.evaluate(name => showPage(name),name);
                await expect(page.locator("#" + name + "-page")).toBeVisible();
            }
            if (name === "news") {
                await page.locator("#newsSymbol").selectOption("AMD");
                await expect(page.locator("#newsHeadlines a").first()).toBeVisible();
                await expect(page.locator("#newsPrimary a")).toHaveCount(2);
            }
            if (name === "trending") await expect(page.locator(".trend-row").first()).toBeVisible();
            const overflow = await page.evaluate(()=>document.documentElement.scrollWidth > window.innerWidth);
            expect.soft(overflow,name + " should fit the viewport").toBe(false);
            const results = await new AxeBuilder({page}).analyze();
            for (const problem of results.violations) {
                violations.push({
                    name,id:problem.id,reason:problem.nodes[0].failureSummary,
                    elements:problem.nodes.slice(0,5).map(node=>node.target)
                });
            }
            if (name === "brief") await page.keyboard.press("Escape");
        }
        expect(violations).toEqual([]);
    });
}

test("keyboard-operated panels expose their controls and results",async({page})=>{
    test.setTimeout(90000);
    await page.setViewportSize({width:360,height:780});
    await installFeeds(page);
    await visit(page);
    const issues=[];
    const inspect=async panel=>{
        const {violations}=await new AxeBuilder({page}).analyze();
        for(const v of violations) issues.push({panel,id:v.id,target:v.nodes[0].target,why:v.nodes[0].failureSummary});
    };
    await page.locator("#profileButton").click();
    await inspect("sign in");
    await page.keyboard.press("Escape");
    await page.locator("#miniTutorLauncher").click();
    await inspect("quick tutor");
    await page.keyboard.press("Escape");
    await page.locator("#mobileMoreButton").click();
    await inspect("more pages");
    await page.keyboard.press("Escape");
    await page.locator("#nextLesson").click();
    await inspect("lesson");
    await page.getByLabel("Partial ownership of a company").check();
    await page.locator("#quizSubmit").click();
    await expect(page.locator("#quizResult")).toContainText("Lesson complete!");
    await inspect("answer review");
    await page.keyboard.press("Escape");
    await page.locator('.bottom-nav [data-page="portfolio"]').click();
    await page.getByRole("button",{name:"Review paper order"}).click();
    await expect(page.locator("#paperReview")).toBeVisible();
    await inspect("practice preview");
    await page.keyboard.press("Escape");
    await page.locator('.bottom-nav [data-page="home"]').click();
    await openUpdate(page);
    await page.locator("[data-draft-study]").click();
    await expect(page.locator("#journalSources a")).toHaveCount(3);
    await inspect("journal editor");
    await page.locator("#orderStudyChart summary").first().click();
    await page.locator("#orderStudyChart .study-data-details summary").click();
    await inspect("order study chart");
    await page.locator("#orderShares").fill("1.25");
    await page.locator('.bottom-nav [data-page="markets"]').click();
    await page.locator('[data-stock="MSFT"]').click();
    await page.getByRole("button",{name:"Set up paper buy"}).click();
    await expect(page.locator("#paperSwitch")).toBeVisible();
    await inspect("replace draft");
    await page.keyboard.press("Escape");
    expect(issues).toEqual([]);
});
