"use strict";

// Exercise the same production route as the app. Publish only aggregate
// diagnostics. Never print provider payloads, private URLs or error bodies.
const {once} = require("node:events");
const {createApp} = require("../backend");
const {snapshot} = require("../public/market-context");

async function checkFeed({env = process.env,fetchImpl} = {}) {
    const app = createApp({env:{...env,NODE_ENV:"production",ALLOW_YAHOO_FINANCE:"false"},fetchImpl});
    const server = app.listen(0,"127.0.0.1");
    try {
        await once(server,"listening");
        const res = await fetch("http://127.0.0.1:" + server.address().port + "/api/trending-stocks",
            {signal:AbortSignal.timeout(11000),redirect:"error"});
        const data = await res.json();
        if (!res.ok) {
            if (data.code === "disabled") return {ok:false,message:"Quote access is disabled by LIVE_DATA."};
            if (data.code === "unconfigured") return {ok:false,message:"No licensed feed configured. See MARKET-DATA.md for Alpaca SIP or HTTPS batch settings."};
            if (data.code === "provider_wait") return {ok:false,message:"Provider access or rate limit. Check entitlements and wait at least " + data.retryAfterSeconds + " seconds."};
            return {ok:false,message:"No usable response. Verify credentials, feed selection, time range and response format."};
        }
        const view = snapshot(data);
        const {ranked,excluded,expected,session,checks} = view;
        const count = key => ranked.filter(q=>q[key]).length;
        const checked = checks.every(check=>check.valid);
        const periods = ranked.length ? " Quote times " + new Date(view.firstTime).toISOString() + " to " +
            new Date(view.lastTime).toISOString() + "." : "";
        const delay = [...new Set(ranked.map(q=>q.delayMinutes === null ? "unknown" : q.delayMinutes+" min"))];
        const status = !checks.length ? "no extra check" : checked ? "checked" : "unverified";
        return {
            ok:ranked.length > 0 && checked,
            message:"Scheduled session " + session.phase + ". " + ranked.length + "/" + expected +
                " comparable, " + excluded.length + " excluded." + periods +
                (delay.length ? " Delay " + delay.join(", ") + "." : "") +
                " History complete for comparison on " + count("observed30m") + ", partial on " + count("partial30m") +
                ". Eligible scenarios " + count("estimate30m") + ". Interruptions " + status + "."
        };
    } catch {
        return {ok:false,message:"Feed check failed. Verify server settings and network access."};
    } finally {
        server.close();
        server.closeAllConnections();
    }
}

if (require.main === module) {
    checkFeed().then(({ok,message})=>{
        console.log(message);
        if (!ok) process.exitCode = 1;
    }).catch(()=>{
        console.error("Could not run the local feed check.");
        process.exitCode = 1;
    });
}

module.exports = {checkFeed};
