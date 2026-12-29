"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {checkFeed} = require("../scripts/check-feed");
const batch = {MARKET_FEED_NAME:"Example Exchange",MARKET_FEED_TOKEN:"example-credential",
    MARKET_FEED_URL:"https://private.example.test/quotes",MARKET_FEED_PUBLIC_URL:"https://public.example.test/"};
const now = Date.parse("2026-12-29T17:01:30Z");
const quote = {symbol:"AAPL",price:215.12,previousPrice:211.05,currency:"USD",
    marketTime:new Date(now-60000).toISOString(),delayMinutes:15};

test("the configuration check never falls back to experimental traffic",async()=>{
    let requests = 0;
    const fetchImpl = async()=>{requests++;throw new Error("Unexpected request");};
    for (const env of [{},{ALLOW_YAHOO_FINANCE:"true"},{LIVE_DATA:"false",...batch},{MARKET_FEED_PROVIDER:"alpaca"}]) {
        assert.equal((await checkFeed({env,fetchImpl})).ok,false);
    }
    assert.equal(requests,0);
});

test("a feed check exercises one production batch and reports only counts, timings and eligibility",async t=>{
    t.mock.method(Date,"now",()=>now);
    let count = 0;
    const fetchImpl = async()=>{count++;return Response.json({quotes:[quote]});};
    const result = await checkFeed({env:batch,fetchImpl});
    assert.equal(count,1);
    assert.equal(result.ok,true);
    assert.match(result.message,/1\/12 comparable/);
    assert.match(result.message,/Delay 15 min/);
    assert.match(result.message,/Eligible scenarios 0/);
    assert.doesNotMatch(result.message,/AAPL|215\.12|211\.05|example|credential|private/i);
    const missingStatus = await checkFeed({env:{...batch,MARKET_HALT_CHECK:"batch"},fetchImpl});
    assert.equal(missingStatus.ok,false);
    assert.match(missingStatus.message,/unverified/);
});

test("feed errors and throttles reveal neither the endpoint nor the upstream response",async()=>{
    for (const status of [403,429,500]) {
        const result = await checkFeed({env:batch,fetchImpl:async()=>new Response("private upstream message",{status})});
        assert.equal(result.ok,false);
        assert.doesNotMatch(result.message,/private|example-credential|example\.test|upstream message/);
        if (status === 429) assert.match(result.message,/wait at least 60 seconds/);
    }
});
