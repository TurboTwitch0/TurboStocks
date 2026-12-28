"use strict";
const path = require('node:path');
const express = require('express');
const Parser = require('rss-parser');
const MarketContext = require('./public/market-context');
const {createQuoteLoader, quoteResponse, SYMBOLS} = require('./market-data');
function safeHttpUrl(value) {
    try {const url = new URL(String(value || '')); return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';} catch {return '';}
}
async function readLimited(response, limit = 1024 * 1024) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Provider response has no body.');
    const chunks = []; let size = 0;
    try {
        while (true) {
            const {done,value} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) {await reader.cancel(); throw new Error('Provider response exceeded the size limit.');}
            chunks.push(Buffer.from(value));
        }
    } finally {reader.releaseLock();}
    return Buffer.concat(chunks).toString('utf8');
}
function createApp({fetchImpl = globalThis.fetch, env = process.env, liveData = env.LIVE_DATA !== 'false'} = {}) {
    const app = express();
    const parser = new Parser({customFields:{item:[["source","publisher"]]}});
    const newsCache = new Map(), pendingNews = new Map(), rates = new Map();
    let quoteCache = null, pendingQuotes = null;
    let indexCache = null, pendingIndices = null;
    app.disable('x-powered-by'); app.set('query parser','simple');
    app.use((req,res,next) => {
        res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()', 'Content-Security-Policy':"frame-ancestors 'self'; object-src 'none'; base-uri 'self'"});
        if (req.path.startsWith('/api/')) res.set('Cache-Control','no-store');
        next();
    });
    app.use('/api',(req,res,next) => {
        const now = Date.now(), key = req.ip;
        for (const [ip,bucket] of rates) if (now - bucket.start >= 60000) rates.delete(ip);
        const bucket = rates.get(key);
        if (!bucket) {
            if (rates.size >= 10000) return res.status(429).set('Retry-After','60').json({error:'Server is busy. Retry later.'});
            rates.set(key,{start:now,count:1});
        } else if (++bucket.count > 40) return res.status(429).set('Retry-After','60').json({error:'Too many requests. Wait a minute.'});
        next();
    });
    app.get('/health',(req,res)=>res.json({status:'online',service:'Turbo Stocks',tutor:'Built-in study guide and optional on-device model',accounts:'Browser-local demo profiles'}));
    const cooldown = new Map();
    function providerFailure(res, error, message) {
        if (error.retryAt > Date.now()) {
            const wait = Math.ceil((error.retryAt - Date.now()) / 1000);
            res.set("Retry-After",String(wait));
            return res.status(502).json({error:message,code:"provider_wait",retryAfterSeconds:wait});
        }
        return res.status(502).json({error:message});
    }
    async function requestText(url, {signal = AbortSignal.timeout(8000), headers = {}} = {}) {
        const busy = () => Object.assign(new Error("Provider busy"), {retryAt:cooldown.get(url.host)});
        if (cooldown.get(url.host) > Date.now()) throw busy();
        const response = await fetchImpl(url, {signal, redirect:"error", headers:{"User-Agent":"TurboStocks/1.6", ...headers}});
        if (!response.ok) {
            await response.body?.cancel().catch(()=>{});
            if ([401,403,429,503].includes(response.status)) {
                const retry = response.headers.get("Retry-After");
                const until = /^\d+$/.test(retry) ? Date.now() + Number(retry)*1000 : Date.parse(retry);
                const minimum = [401,403].includes(response.status) ? 15*60000 : 60000;
                // Simultaneous responses must never shorten another response’s cooldown.
                cooldown.set(url.host, Math.max(cooldown.get(url.host) || 0, Date.now()+minimum, Number.isFinite(until) ? until : 0));
                throw busy();
            }
            throw new Error("Provider unavailable");
        }
        return readLimited(response);
    }
    const provider = createQuoteLoader(requestText, env);

    app.get('/api/search',async (req,res) => {
        const ticker = req.query.symbol;
        if (ticker !== undefined && !SYMBOLS.has(ticker)) return res.status(400).json({error:'Unknown tracked symbol.'});
        const query = ticker ? `"${SYMBOLS.get(ticker)}" ${ticker} stock when:5d` : typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g,' ').slice(0,180) : '';
        if (!query) return res.status(400).json({error:'A search query is required.'});
        if (!liveData) return res.status(503).json({error:'External data is disabled on this server.', code:'disabled'});
        const key = ticker ? "symbol:" + ticker : "q:" + query.toLowerCase();
        const cached = newsCache.get(key);
        const marketNews = key === "q:stock market";
        if (cached && Date.now() - cached.at < (ticker ? 600000 : 60000)) return res.json({...cached.data,query,cached:true});
        try {
            if (!pendingNews.has(key)) {
                if (pendingNews.size >= 100) return res.status(503).json({error:'News search is busy. Retry later.'});
                const promise = (async () => {
                    const url = new URL('https://news.google.com/rss/search');
                    const terms = marketNews
                        ? '("S&P 500" OR "Nasdaq Composite" OR "Dow Jones Industrial Average" OR "U.S. stocks") when:5d'
                        : query;
                    for (const [name,value] of Object.entries({q:terms,hl:'en-US',gl:'US',ceid:'US:en'})) url.searchParams.set(name,value);
                    const feed = await parser.parseString(await requestText(url));
                    const items = (feed.items || []).filter(item => item.title?.trim()).map(item => ({
                        title: item.title.trim().slice(0,240), link: safeHttpUrl(item.link),
                        publisher: String(item.publisher?._ || (typeof item.publisher === 'string' ? item.publisher : '')).trim().slice(0,100),
                        publishedAt: item.isoDate || item.pubDate || '', summary: String(item.contentSnippet || '').slice(0,300)
                    }));
                    // Filter before taking five. A bad date or a mismatched title
                    // near the top of an RSS feed must not hide a usable source.
                    const selected = marketNews ? MarketContext.marketHeadlines({articles:items}) :
                        ticker ? MarketContext.articles({articles:items},ticker) : items.slice(0,5);
                    const articles = selected.map(({time,...item})=>item);
                    const data = {query,fetchedAt:new Date(Date.now()).toISOString(),source:'Google News RSS',articles};
                    if (newsCache.size >= 100) newsCache.delete(newsCache.keys().next().value);
                    newsCache.set(key,{at:Date.now(),data}); return data;
                })().finally(()=>pendingNews.delete(key));
                pendingNews.set(key,promise);
            }
            res.json({...await pendingNews.get(key),query});
        } catch (error) {
            providerFailure(res,error,'Could not retrieve news. Try again later.');
        }
    });
    async function loadQuotes() {
        const data = await provider.load();
        quoteCache = {at:Date.now(), data};
        return data;
    }
    app.get('/api/trending-stocks',async (req,res)=>{
        if (!liveData) return res.status(503).json({error:'External data is disabled on this server.', code:'disabled'});
        if (!provider.enabled) return res.status(503).json({error:'A licensed market feed has not been configured.', code:'unconfigured'});
        if (quoteCache && Date.now() - quoteCache.at < 45000) return res.json({...quoteResponse(quoteCache.data),cached:true});
        try {
            if (!pendingQuotes) pendingQuotes = loadQuotes().finally(()=>pendingQuotes=null);
            res.json(quoteResponse(await pendingQuotes));
        } catch (error) {providerFailure(res,error,'Could not retrieve provider quotes. Sample trading is separate.');}
    });
    app.get('/api/market-indices',async (req,res)=>{
        if (!liveData) return res.status(503).json({error:'External data is disabled on this server.', code:'disabled'});
        if (!provider.loadIndices) return res.status(503).json({error:'Separate index lookup unavailable.', code:'unconfigured'});
        try {
            const cached = !!indexCache && Date.now() - indexCache.at < 60000;
            if (!cached) {
                if (!pendingIndices) pendingIndices = provider.loadIndices().then(data=>{
                    indexCache = {at:Date.now(),data};
                }).finally(()=>pendingIndices=null);
                await pendingIndices;
            }
            const {data} = indexCache;
            res.json({...data, cached, indices:MarketContext.indexLevels(data)});
        } catch (error) {providerFailure(res,error,'Could not retrieve index levels.');}
    });
    app.get(['/css','/style.css'],(req,res)=>res.redirect(308,'/styles.css'));
    app.get('/java',(req,res)=>res.redirect(308,'/app.js'));
    app.use(express.static(path.join(__dirname,'public'),{index:'index.html',maxAge:0}));
    app.use('/api',(req,res)=>res.status(404).json({error:'Unknown API endpoint.'}));
    app.use((req,res)=>res.status(404).type('text').send('Page not found.'));
    app.use((error,req,res,next)=>{console.error('Request failed:', error.name);res.status(500).json({error:'Request could not be completed.'});});
    return app;
}
const app = createApp();
if (require.main === module) {
    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535.');
    app.listen(port,()=>console.log(`Turbo Stocks running on http://localhost:${port}`));
}
module.exports = app;
module.exports.createApp = createApp;

