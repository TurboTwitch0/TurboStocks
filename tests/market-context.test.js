"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {snapshot,articles,marketHeadlines,recapReports,readingPrompt,issuer,filings,link,relativeChange,eventsDuringOutlook} = require("../public/market-context");
const {session,timestamp} = require("../public/market-clock");
const {readQuote,SYMBOLS} = require("../market-data");

const now = Date.parse("2026-12-23T16:45:00Z");
const iso = ms => new Date(ms).toISOString();
const quote = (symbol,price,extra = {}) => ({symbol,price,previousPrice:100, currency:"USD",marketTime:iso(now),...extra});
const story = (title,suffix,time=now) => ({title,publisher:"Test Reporter",link:"https://example.test/" + suffix,publishedAt:iso(time)});

test("breadth recomputes changes, takes the latest print once and ranks each side separately",()=>{
    const data = {quotes:[
        quote("AAPL",112,{marketTime:iso(now-1000)}),quote("AAPL",107,{change:-20,priceChange:-20}),
        quote("MSFT",104),quote("TSLA",99),quote("JPM",100),quote("NVDA",95),quote("NFLX",101),
        quote("AMD",103),quote("GOOGL",96),quote("AMZN",96),quote("AMZN",97,{marketTime:iso(now-10000)})
    ]};
    const view = snapshot(data,now);
    assert.equal(view.expected,12);
    assert.equal(view.ranked.length,9);
    assert.deepEqual([view.up,view.flat,view.down],[4,1,4]);
    assert.deepEqual(view.gainers.map(q=>q.symbol),["AAPL","MSFT","AMD"]);
    assert.deepEqual(view.losers.map(q=>q.price),[95,96,96]);
    assert.equal(view.gainers[0].price,107);
    assert.equal(view.gainers[0].priceChange,7);
    assert.equal(view.median,0);
    assert.equal(data.quotes[1].change,-20,"provider object is not mutated");
});

test("flat, one-sided and empty markets never invent a second side",()=>{
    const flat=snapshot({quotes:[quote("MSFT",100)]},now);
    assert.deepEqual([flat.gainers,flat.losers,flat.flat],[[],[],1]);
    const positive=snapshot({quotes:[quote("MSFT",101),quote("TSLA",105)]},now);
    assert.equal(positive.median,3);
    assert.deepEqual(positive.losers,[]);
    const negative=snapshot({quotes:[quote("JPM",99)]},now);
    assert.equal(negative.gainers.length,0);
    for (const malformed of [null,{}, {quotes:{}}, {quotes:[null,{symbol:{toString:null}},quote("ZZZ",200),quote("AMD",0),quote("META",null),
        quote("AMD",104,{previousPrice:0}),quote("JPM",120,{currency:"EUR"}),quote("MSFT",Infinity)]}]) {
        const view=snapshot(malformed,now);
        assert.equal(view.all.length,0);
        assert.equal(view.firstTime,null);
        assert.equal(view.median,null);
    }
});

test("stale, missing and timezone-free timestamps are excluded, as-of times do not come from retrieval",()=>{
    const data={fetchedAt:iso(now),cached:true,source:"  Example feed  ",sourceUrl:"https://example.test/markets",
        quotes:[quote("AAPL",130,{marketTime:iso(now-300001)}),quote("JPM",106,{marketTime:""}),
            quote("META",110,{marketTime:"2026-12-23T16:45:00"}),quote("MSFT",125,{marketTime:iso(now+1000)}),
            quote("NVDA",99,{marketTime:iso(now-15*60000),delayMinutes:15}),quote("TSLA",102)]};
    const view=snapshot(data,now);
    assert.deepEqual(view.excluded.map(q=>q.status),["stale","unknown","unknown"]);
    assert.deepEqual(view.ranked.map(q=>q.status),["recent","delayed"]);
    assert.equal(view.lastTime,now);
    assert.equal(view.firstTime,now-15*60000);
    assert.equal(view.source,"Example feed");
    assert.equal(view.sourceUrl,data.sourceUrl);
    assert.equal(view.cached,true);
    assert.equal(view.ranked[1].scenarioReason,"delayed");
    assert.equal(snapshot(data,now+5*60000+1).ranked.length,0,"a print ahead of the feed clock never becomes current in a cached response");
    for (const bad of ["2026-02-30T16:45:00Z","2026-12-23","2026-12-23 16:45",null,1666542200]) assert.ok(Number.isNaN(timestamp(bad)));
    assert.equal(timestamp("2026-12-23T11:45:00-05:00"),now);
});

test("the browser validates scenario numbers and suppresses expired, delayed and closed estimates",()=>{
    const times = Array.from({length:31},(_,i)=>now/1000+(i-30)*60);
    const prices = times.map((_,i)=>100+i*.02);
    const valid = readQuote("AAPL",{meta:{regularMarketPrice:100.6,chartPreviousClose:100,regularMarketTime:now/1000,currency:"USD"},
        timestamp:times,indicators:{quote:[{close:prices}]}
    },now);
    const get = (changes,at=now) => snapshot({quotes:[{...valid,...changes}]},at).all[0];
    assert.ok(get({}).estimate30m);
    for (const malformed of [{low:2},{highPercent:65},{sampleBars:28},{move:null},{windowChanges:[10,13]},
        {lastBarTime:iso(now+1)},{lastBarTime:iso(now-300001)},{shrink:.75},{volatilityPercent:0},
        {sampleBars:30},{windowChanges:[.05,.5,10]},{lastBarTime:iso(now-60000)},{shrink:.04}]) {
        assert.equal(get({estimate30m:{...valid.estimate30m,...malformed}}).estimate30m,null,JSON.stringify(malformed));
    }
    for (const observed30m of [null,{}, {...valid.observed30m, changes:valid.observed30m.changes.with(25,2)}]) {
        assert.equal(get({observed30m}).estimate30m,null);
        assert.equal(get({observed30m}).scenarioReason,"history-invalid");
    }
    assert.equal(get({delayMinutes:15}).estimate30m,null);
    assert.equal(get({},now+300001).scenarioReason,"stale");
    const close=session(now).closeAt;
    assert.equal(get({},close).scenarioReason,"closed");
    assert.equal(get({},close).estimate30m,null);
});

test("relative performance requires at least three comparably timed quotes",()=>{
    const batch = [quote("AAPL",104),quote("TSLA",101),quote("MSFT",99)];
    const view = snapshot({quotes:batch},now);
    assert.equal(relativeChange(view.gainers[0],view),3);
    assert.equal(relativeChange(view.losers[0],view),-2);
    const small = snapshot({quotes:batch.slice(1)},now);
    assert.equal(relativeChange(small.ranked[0],small),null);
    const mixed = snapshot({quotes:[...batch,quote("JPM",105,{delayMinutes:15})]},now);
    assert.equal(relativeChange(mixed.ranked[0],mixed),null);
});

test("outlook risks include only verified times within the horizon and the relevant company",()=>{
    const risks = (symbol,utc) => eventsDuringOutlook({symbol,marketTime:utc,estimate30m:{horizonMinutes:30}});
    assert.equal(risks("AAPL","2026-12-30T18:29:59Z").length,0);
    assert.equal(risks("AAPL","2026-12-30T18:30:00Z")[0].name,"FOMC meeting minutes");
    assert.equal(risks("AAPL","2026-12-30T19:00:00Z").length,0);
    assert.equal(risks("AMD","2027-01-05T17:44:00Z")[0].symbol,"AMD");
    assert.deepEqual(risks("NVDA","2027-01-05T17:44:00Z"),[]);
    assert.deepEqual(risks("AVGO","2026-12-31T04:50:00Z"),[]);
    assert.deepEqual(eventsDuringOutlook(quote("AAPL",102)),[]);
});

test("dated reporting is relevant, attributed, sorted, deduplicated and safe to open",()=>{
    const named = story("NVIDIA reports revenue - Test Reporter","report",now-60000);
    const ticker = story("A change to NVDA estimates","update");
    const unusable = [
        null,{},story("NVDA future","future",now+1),story("NVDA archive","archive",now-5*86400000-1),
        {...story("NVDA missing publication","undated"),publishedAt:""},
        {...story("NVDA invalid link","url"), link:"javascript:alert(0)"},
        {...story("NVDA dubious link","user"), link:"https://user:password@invalid.test"},
        {...story("NVDA insecure","http"), link:"http://example.test"}
    ];
    const feed={articles:[story("Apple news","other"),named,ticker,story("NVDA unrelated title","update"),
        story("NVIDIA reports revenue","different-url"),story("CONVDA has no ticker match","partial"), ...unusable]};
    const matches=articles(feed,"NVDA",now);
    assert.deepEqual(matches.map(a=>a.title),[ticker.title,"NVIDIA reports revenue"]);
    assert.equal(matches[1].link,named.link);
    assert.equal(matches[1].publisher,"Test Reporter");
    assert.equal(matches[1].publishedAt,named.publishedAt);
    assert.equal(articles(feed,"AAPL",now).length,1);
    assert.equal(articles({articles:unusable},"",now).length,0);
    assert.equal(articles(feed,"INVALID",now).length,0);
    for (const [symbol] of SYMBOLS) assert.ok(link(issuer(symbol)),symbol);
    assert.equal(issuer("INVALID"),"");
    assert.equal(snapshot({sourceUrl:"https://private:token@example.test/"},now).sourceUrl,"");
});

test("company recaps distinguish session reporting from later news even after a busy holiday weekend",()=>{
    const sunday=Date.parse("2026-12-27T15:00:00Z");
    const print=Date.parse("2026-12-24T18:00:00Z");
    const q=quote("MSFT",110,{marketTime:iso(print)});
    const sessionStory=story("Microsoft reports new orders","orders",print-1800000);
    const later=Array.from({length:9},(_,i)=>story("MSFT update "+i,"post-"+i,sunday-(i+1)*60000));
    const data={articles:[...later,sessionStory,story("MSFT earlier news","early",print-3600000)]};
    const selected=articles(data,"MSFT",sunday);
    assert.equal(selected.length,5);
    assert.equal(selected.at(-1).link,sessionStory.link);
    const paired=recapReports({articles:selected},q,sunday);
    assert.deepEqual(paired.map(x=>[x.timing,x.article.link]),[
        ["during",sessionStory.link],["after",later[0].link]
    ]);
    assert.equal(recapReports({articles:later},q,sunday)[0].timing,"after");
    assert.deepEqual(recapReports(data,{...q,marketTime:""},sunday),[]);
    const pre=story("Microsoft annual meeting","pre",print-6*3600000);
    assert.equal(recapReports({articles:[pre]},q,sunday)[0].timing,"before");
    assert.equal(articles({articles:[story("Meta reports quarterly results","meta")]},"META",now).length,1);
});


test("the general briefing keeps market recaps and diverse publishers ahead of ticker directories",()=>{
    const sunday=Date.parse("2026-12-27T17:00:00Z");
    const atClose=Date.parse("2026-12-24T18:05:00Z");
    const items=[
        ...Array.from({length:6},(_,i)=>({...story("Stock market week ahead "+i,"week"+i,sunday-(i+1)*60000),publisher:"Weekly"})),
        story("Microsoft (MSFT) Stock Price: Pre-Market, Overnight & 24/7","quote",sunday),
        story("S&P 500 Index","level",sunday),
        {...story("US stocks end higher","recap",atClose),publisher:"Market Daily"},
        {...story("U.S. stocks end higher","duplicate",atClose),publisher:"Syndication"},
        {...story("Nasdaq Composite closes up","nasdaq",atClose+60000),publisher:"City Journal"},
        {...story("Stock futures edge up","futures",sunday-500000),publisher:"Business Wire"},
        {...story("Wall St week ahead","wall",sunday-590000),publisher:"Country Paper"}
    ];
    const result=marketHeadlines({articles:items},sunday);
    assert.deepEqual(result.map(a=>a.publisher),["Weekly","Business Wire","Country Paper","City Journal","Market Daily"]);
    assert.equal(articles({articles:items},"MSFT",sunday).length,0);
    assert.equal(articles({articles:[story("Microsoft stock price rises after the open","move")]},"MSFT",now).length,1);
    assert.equal(marketHeadlines({articles:items.slice(0,6)},sunday).length,5);
});


test("recap selection favors a dated development over directories, questions and price targets",()=>{
    const print = Date.parse("2026-12-24T18:00:00Z");
    const later = print+7200000;
    const wire = story("AMD announces a new director","director",print-130000);
    const company = story("AMD files its quarterly results","results",print+60000);
    const raw = {articles:[
        story("Advanced Micro Devices (AMD) Technical Analysis","profile",print),
        story("Advanced Micro Devices (AMD) Earnings Dates, Call Summary & Reports","dates",print),
        story("Advanced Micro Devices (AMD) Stock Price and Data","price",print),
        story("New price target for AMD","target",print-10000),wire,
        story("Could AMD break a record?","opinion",later),company
    ]};
    const selected=articles(raw,"AMD",later);
    assert.equal(selected.length,4);
    const paired=recapReports({articles:selected},quote("AMD",210,{marketTime:iso(print)}),later);
    assert.deepEqual(paired.map(a=>a.article.link),[wire.link,company.link]);
    assert.deepEqual(paired.map(a=>a.timing),["during","after"]);
});


test("an observed chart rejects corrupt, future, misplaced or disconnected prices on the client",()=>{
    const trace = {startTime:iso(now-30*60000),endTime:iso(now),changes:Array(31).fill(0)};
    const read = (observed30m, when=now) => snapshot({fetchedAt:iso(now),quotes:[quote("AAPL",100,{observed30m})]},when).all[0];
    assert.deepEqual(read(trace).observed30m,trace);
    assert.equal(read(trace,now+301000).observed30m,null);
    for (const changed of [
        {changes:null}, {changes:Array(31)}, {changes:Array(30).fill(0)}, {changes:Array(31).fill(1)},
        {endTime:iso(now+1)}, {startTime:iso(now-31*60000)}, {startTime:iso(now-30*60000).slice(0,19)},
        ...[null,undefined,-101,"1",NaN,Infinity,"<path/>"].map(value=>({changes:trace.changes.with(15,value)})),
        {changes:trace.changes.with(10,null).with(11,null)}, {changes:trace.changes.with(30,null)},
        {changes:trace.changes.with(1,null).with(3,null).with(5,null)}
    ]) {
        assert.equal(read({...trace,...changed}).observed30m,null);
    }
});

test("a normalized chart breaks the SVG line at gaps and gives equal prices a flat scale",()=>{
    const {traceGeometry} = require("../public/market-context");
    const g = traceGeometry([0,2,null,-2,0]);
    assert.deepEqual(g.heights,[50,6,null,94,50]);
    assert.equal(g.baseline,50);
    assert.equal(g.runs.length,2);
    assert.equal(g.runs[0].end,10);
    assert.equal(g.runs[1].start,30);
    assert.doesNotMatch(g.runs.map(r=>r.line).join(""),/NaN|null|undefined/);
    assert.deepEqual(traceGeometry([0,0,0]).heights,[50,50,50]);
});

test("a watchlist snapshot uses saved symbols for both coverage and breadth, even if none were returned",()=>{
    const data = {quotes:[
        quote("AAPL",105),quote("MSFT",120),quote("TSLA",95),quote("GOOGL",100),
        quote("AMD",99,{marketTime:iso(now-301000)})
    ]};
    const saved = ["MSFT","MSFT","GOOGL","TSLA","AMD","unknown","JPM"];
    const view = snapshot(data,now,saved);
    assert.equal(view.watchOnly,true);
    assert.deepEqual([view.up,view.flat,view.down],[1,1,1]);
    assert.equal(view.gainers[0].symbol,"MSFT");
    assert.equal(view.losers[0].symbol,"TSLA");
    assert.equal(view.median,0);
    assert.equal(view.all.length,4);
    assert.equal(view.expected,5);
    assert.deepEqual(view.excluded.map(q=>q.symbol),["AMD"]);
    assert.equal(snapshot(data,now).all.length,5);
    assert.equal(snapshot(data,now,[]).expected,0);
    assert.equal(snapshot(data,now,[]).all.length,0);
    assert.equal(snapshot(data,now,["JPM"]).expected,1);
    assert.equal(snapshot(data,now,["JPM"]).ranked.length,0);
});

test("Trending sorts observed and day changes separately with unranked prices always last",()=>{
    const {trendOrder} = require("../public/market-context");
    const observation = change => ({startTime:iso(now-30*60000),endTime:iso(now),changes:Array(31).fill(0).with(30,change)});
    const view = snapshot({quotes:[
        quote("AAPL",102,{observed30m:observation(-1)}), quote("NVDA",98,{observed30m:observation(2)}),
        quote("JPM",103), quote("TSLA",104,{marketTime:iso(now-360000)})
    ]},now);
    const order = name => trendOrder(view,name).map(q=>q.symbol);
    assert.deepEqual(order("day-up"),["JPM","AAPL","NVDA","TSLA"]);
    assert.deepEqual(order("day-down"),["NVDA","AAPL","JPM","TSLA"]);
    assert.deepEqual(order("half-up"),["NVDA","AAPL","JPM","TSLA"]);
    assert.deepEqual(order("half-down"),["AAPL","NVDA","JPM","TSLA"]);
    assert.deepEqual(order("symbol"),["AAPL","JPM","NVDA","TSLA"]);
    assert.deepEqual(view.ranked.map(q=>q.symbol),["JPM","AAPL","NVDA"]);
});

test("30-minute breadth compares exactly the same stocks, end minute and delay on both sides",()=>{
    const {intradayBreadth,oppositeMove} = require("../public/market-context");
    const observation = (change,offset=0) => ({startTime:iso(now-30*60000+offset),endTime:iso(now+offset),changes:Array(31).fill(0).with(30,change)});
    const input = [
        quote("AAPL",105,{observed30m:observation(-1.2)}),
        quote("NVDA",94,{observed30m:observation(1.65)}),
        quote("MSFT",102,{observed30m:observation(0)}),
        quote("GOOGL",104),
        quote("AMD",105,{observed30m:observation(-.8,-60000)})
    ];
    const view = snapshot({quotes:input},now);
    const result = intradayBreadth(view);
    assert.equal(result.size,3);
    assert.equal(result.end,now);
    assert.deepEqual(result.recent,{up:1,flat:1,down:1});
    assert.deepEqual(result.day,{up:2,flat:0,down:1});
    assert.deepEqual(result.opposite.map(q=>q.symbol),["NVDA","AAPL"]);
    assert.equal(oppositeMove(view.all[4]),false,"a different minute is excluded from the comparison");
    assert.equal(intradayBreadth(snapshot({quotes:input},now,["NVDA","AMD","AAPL"])),null);
    input[1].delayMinutes = 15;
    assert.equal(intradayBreadth(snapshot({quotes:input},now)),null);
    input[1].delayMinutes = null;
    input[1].marketTime = iso(now-60000);
    input[1].observed30m = observation(1.65,-60000);
    assert.equal(intradayBreadth(snapshot({quotes:input},now)),null);
});

test("issuer and SEC links resolve from tracked symbols only",()=>{
    const ids = {AAPL:320193, MSFT:789019, NVDA:1045810, TSLA:1318605, AMD:2488, META:1326801,
        GOOGL:1652044, AMZN:1018724, JPM:19617, NFLX:1065280, AVGO:1730168, PLTR:1321655};
    assert.equal(Object.keys(ids).length,SYMBOLS.size);
    for (const symbol of SYMBOLS.keys()) {
        assert.equal(filings(symbol),"https://www.sec.gov/edgar/browse/?CIK="+ids[symbol]);
        assert.ok(link(issuer(symbol)));
    }
    for (const invalid of ["ALL","__proto__","constructor","AAPL?redirect=other",""]) {
        assert.equal(filings(invalid),"");
        assert.equal(issuer(invalid),"");
    }
});

test("a concrete overnight announcement and in-session report survive a rush of forecasts",()=>{
    const time = Date.parse("2026-12-23T18:30:00Z");
    const print = quote("AAPL",118,{marketTime:iso(time)});
    const pre = story("Apple announces quarterly results","release",Date.parse("2026-12-23T12:00:00Z"));
    const report = story("Apple reports new sales data","sales",time-120*60000);
    const pitches = Array.from({length:8},(_,i)=>story("Apple price target "+i+" may surprise investors","target"+i,time-i*60000));
    const feed = {articles:[...pitches,report,pre]};
    const list = articles(feed,"AAPL",time);
    assert.deepEqual(list.map(item=>item.link),[...pitches.slice(0,3),report,pre].map(item=>item.link));
    assert.deepEqual(recapReports({articles:list},print,time).map(({timing,article})=>[timing,article.link]),[
        ["before",pre.link],["during",report.link]
    ]);
    const prior = {...pre,publishedAt:"2026-12-22T19:59:00Z"};
    assert.deepEqual(recapReports({articles:[prior,report]},print,time).map(item=>item.timing),["during"]);
    assert.match(readingPrompt(pre.title),/reported results/);
    assert.match(readingPrompt(pitches[0].title),/opinion/);
    assert.match(readingPrompt("AAPL merger proposal"),/approvals/);
    assert.match(readingPrompt("Apple antitrust lawsuit"),/ruling/);
    assert.equal(readingPrompt("Apple opens a new store"),"");
});

test("a brokerage target for another stock does not become the bank’s own company news",()=>{
    const other = story("JPMorgan upgrades Apple to overweight","broker");
    const bank = story("JPMorgan Chase reports quarterly earnings","bank");
    const feed={articles:[other,bank]};
    assert.deepEqual(articles(feed,"JPM",now).map(x=>x.link),[bank.link]);
    assert.deepEqual(articles(feed,"AAPL",now).map(x=>x.link),[other.link]);
});

test("economic and matching corporate dates are distinct from actual outcomes on the observed timeline",()=>{
    const {eventsDuringObservation} = require("../public/market-context");
    function window(symbol, startTime, endTime, marketTime=endTime) {
        return eventsDuringObservation({symbol,marketTime,observed30m:{startTime,endTime}});
    }
    const fed = window("MSFT","2026-12-28T15:13:00Z","2026-12-28T15:43:53Z");
    assert.equal(fed.length,1);
    assert.equal(fed[0].minute,17);
    assert.equal(fed[0].source,"Dallas Fed");
    assert.match(fed[0].href,/dallasfed\.org/);
    assert.equal(window("MSFT","2026-12-28T15:30:00Z","2026-12-28T16:00:00Z")[0].minute,0);
    assert.equal(window("MSFT","2026-12-28T15:00:00Z","2026-12-28T15:30:00Z")[0].minute,30);
    assert.deepEqual(window("MSFT","2026-12-28T15:00:00Z","2026-12-28T15:30:00Z","2026-12-28T15:29:59Z"),[]);
    assert.deepEqual(window("AAPL","2027-01-05T17:50:00Z","2027-01-05T18:20:00Z"),[]);
    assert.equal(window("AMD","2027-01-05T17:50:00Z","2027-01-05T18:20:00Z")[0].name,"AMD at CES");
    assert.deepEqual(window("AVGO","2026-12-31T14:30:00Z","2026-12-31T15:00:00Z"),[]);
    assert.deepEqual(eventsDuringObservation(quote("MSFT",100)),[]);
});

test("an index timestamp after the bell is historical on that trading date only and never counts as a stock",()=>{
    const {indexLevels} = require("../public/market-context");
    const weekend = Date.parse("2026-12-27T19:00:00Z");
    const point = {symbol:"^GSPC",level:5050,previousLevel:5000,marketTime:"2026-12-24T18:41:06Z"};
    const data = {fetchedAt:iso(weekend),indices:[null, point, {...point,symbol:"AAPL"},
        {...point,symbol:"^IXIC",marketTime:"2026-12-23T21:14:00Z"},
        {...point,symbol:"^DJI",marketTime:"2026-12-28T15:00:00Z"}]};
    const [current,older] = indexLevels(data,weekend);
    assert.equal(indexLevels(data,weekend).length,2);
    assert.equal(current.points,50);
    assert.equal(current.change,1);
    assert.equal(current.status,"historical");
    assert.equal(current.afterClose,true);
    assert.equal(older.status,"stale");
    assert.equal(older.afterClose,false);
    const next = indexLevels(data,Date.parse("2026-12-28T15:15:00Z"));
    assert.equal(next.length,2);
    assert.equal(next[0].status,"stale");
    assert.equal(snapshot({...data,quotes:data.indices},weekend).ranked.length,0);
});

test("shared sparkline bounds keep equal moves at equal heights and gaps empty",()=>{
    const {traceGeometry} = require("../public/market-context");
    const small = traceGeometry([0,null,.1,.2],2), large = traceGeometry([0,2,.1,-2],2);
    assert.equal(small.baseline,50);
    assert.equal(small.baseline,large.baseline);
    assert.equal(small.heights[2],large.heights[2]);
    assert.equal(small.heights[1],null);
    assert.equal(large.heights[1],6);
    assert.equal(large.heights[3],94);
});
