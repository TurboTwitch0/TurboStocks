"use strict";
const fs = require("node:fs");
const {defineConfig} = require("@playwright/test");

const port = process.env.PLAYWRIGHT_PORT || "3210";
const baseURL = "http://127.0.0.1:" + port;
const browserName = process.env.PLAYWRIGHT_BROWSER || "chromium";
if (!["chromium","firefox","webkit"].includes(browserName)) throw new Error("Unknown Playwright browser");
const chromium = process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (browserName === "chromium" ? chromium : undefined);
module.exports = defineConfig({
    testDir: "./tests/browser",
    timeout: 45000,
    workers: 2,
    use: {
        browserName,
        actionTimeout: 8000,
        baseURL,
        launchOptions: {executablePath},
        serviceWorkers: "block",
        viewport: {width:1440, height:950},
        timezoneId: "America/Los_Angeles",
        screenshot: "only-on-failure"
    },
    webServer: {
        command: "node backend.js",
        env: {PORT:port, LIVE_DATA:"false"},
        url: baseURL + "/health",
        reuseExistingServer: false
    }
});
