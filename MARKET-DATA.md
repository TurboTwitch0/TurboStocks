# Market data in Turbo Stocks

The Daily Market Update opens on demand. Trending, the optional market view of the watchlist, and the update share `GET /api/trending-stocks`. Markets can show the most recently requested provider quote for comparison. The paper engine always gets the separate fixed prices in `stocks`. The simulated candles and practice sparklines use the same deterministic study series. Its final close matches the fixed paper price, and its last two closes reproduce the sample change to two decimals. Neither represents market history.

## Configuring a permitted feed

Check that the provider permits the intended display, caching, calculations and redistribution. Set server environment variables through the host or process environment. The app does not read a local `.env` file on its own. Keep private values out of `public/`, Git, public URLs and logs.

| Server setting | Purpose |
| --- | --- |
| `LIVE_DATA=false` | Disable both Express quote and news lookups. The static release calendar and practice tools remain available. Independent TradingView embeds still use their own network connections. |
| `MARKET_FEED_PROVIDER` | Choose `alpaca` for the built-in US SIP bars adapter or `batch` for the licensed JSON endpoint. A batch endpoint also works with this setting omitted. |
| `ALPACA_DATA_KEY_ID` and `ALPACA_DATA_SECRET_KEY` | Server credentials for authorized data access. Use the minimum permitted privileges. Never put either value into client code. |
| `ALPACA_SIP_DELAY_MINUTES` | Required for Alpaca. Choose `0` only with current consolidated SIP access, or `15` for eligible historical access. |
| `MARKET_HALT_CHECK` | Optional. Use `batch` to require the status object below or `nasdaq` on a single long-running server authorized to use the trade halt RSS feed. |
| `MARKET_FEED_URL` | Private HTTPS endpoint for a licensed batch feed or a service that adapts a provider to the contract below. |
| `MARKET_FEED_NAME` | Public attribution shown alongside quotes. Use the name required by the provider. |
| `MARKET_FEED_PUBLIC_URL` | Public HTTPS attribution page. Supply no user credentials, query string, fragment or token. |
| `MARKET_FEED_TOKEN` | Optional server-side bearer token. Express sends it only to the configured batch endpoint. |
| `ALLOW_YAHOO_FINANCE` | The existing experimental Yahoo chart adapter is available locally. Set to `false` to disable it. On Vercel, Netlify and in `NODE_ENV=production` it defaults off. Explicitly setting it to `true` requires permission for that use. |

[Yahoo Finance's data policy](https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html) restricts redistribution. A public instance without a permitted feed returns HTTP 503 with `code: "unconfigured"`. The update can still present sourced news, session hours, issuer links and the calendar. The optional **Stocks & sectors on TradingView** view is available even without server quotes. It loads only when opened. It shows the fixed 12 companies and 11 sector ETFs on the provider’s own terms. ETF shares trade at fund prices. These independent, potentially delayed figures never enter the model, breadth, watchlist, ticker rankings or paper trades. No personal holdings are sent to the widget. Opening a company with no quote also gives direct links to its chart, news, issuer and SEC filings.

Configure one backend adapter at a time. Conflicting or incomplete credentials, access failures, throttling and partial responses never trigger an automatic provider switch.

### Verify the configuration

Run `npm run check:feed` with the server environment configured. It starts a temporary loopback listener and requests one quote batch through the production route. It disables the experimental fallback, never requests news or indexes separately and prints only aggregate counts, time range, delay and status. Each run uses the upstream budget of a fresh server. Avoid repeated checks and do not run a second Nasdaq RSS process against an existing instance. The exit code is zero when comparable quotes are available and any requested status checks are current. Closed markets and delayed data can have zero eligible scenarios. A successful response cannot establish licensing rights.

### Alpaca US SIP bars

[The adapter](providers/alpaca.js) reads only [Alpaca stock bars](https://docs.alpaca.markets/reference/stockbars). Two sequential requests share an eight-second deadline. The first covers the prior trading day for the split-adjusted prior close. The second requests up to 160 finished regular-session minutes per symbol through the entitled cutoff. Both batch the same fixed 12 stocks. The origin and path are fixed, credentials go in request headers, redirects are rejected, and the code has no order endpoints.

The quoted USD value is the most recent available **one-minute close**. The timestamp marks the end of that interval. The app labels this basis and the configured delay. The first bar can end at 9:31 a.m. Eastern. The first full 31-point series can end at 10:01 a.m. The adapter omits unverified full-session ranges, volumes and index levels. A partial page, missing prior close, wrong bar order or provider refusal cannot produce a replacement estimate. A 15-minute delay always suppresses the forward section.

Confirm entitlements and separate public-display and redistribution rights with your provider. See [Alpaca’s market data FAQ](https://docs.alpaca.markets/docs/market-data-faq). Having API credentials alone does not establish those rights. No subscription is created by the app.

### Batch contract

Express sends one GET with a comma-separated `symbols` query parameter for the tracked set in [market-data.js](market-data.js). The request has an eight-second deadline, follows no redirects and accepts up to 1 MiB of response data. If a vendor uses another schema, adapt it behind the endpoint or implement a provider adapter in the same module. The client never receives the private endpoint, headers, raw bars or upstream error body.

```ts
type Batch = {
  tradingStatus?: {
    asOf: string
    market: "open" | "closed" | "halted"
    halted: string[]
    recovering?: string[]
  }
  quotes: Array<{
    symbol: string
    currency: "USD"
    price: number
    previousPrice: number
    marketTime: string
    delayMinutes?: number
    dayLow?: number
    dayHigh?: number
    volume?: number
    interval?: "1m"
    bars?: Array<{ time: string, close: number }>
  }>
  indices?: Array<{
    symbol: "^GSPC" | "^IXIC" | "^DJI"
    level: number
    previousLevel: number
    marketTime: string
    delayMinutes?: number
  }>
}
```

Send actual regular-session trade times in ISO 8601 with a `Z` or an explicit offset. Use the prior regular close for `previousPrice`. The quote and bars must use comparable prices and the same symbol. Send the provider's delay in minutes, including zero only when the provider reports no delay. An absent delay is shown as unknown. Send bars in chronological order with the most recent 31 or more one-minute observations from the regular session. Use `interval: "1m"` when supplying one-minute history. Omit missing fields. A quote can be useful without bars.

### Interruptions and unplanned closures

A permitted batch feed can include `tradingStatus`. Report the timestamp with a time zone, the state of the regular US session, and tracked symbols with active halts. Supply `recovering` for symbols that resumed in the last 30 minutes. A supplied check is always enforced. Set `MARKET_HALT_CHECK=batch` to fail closed for scenarios even if a response omits the status. Unexpected closures, market-wide halts and symbol halts exclude affected quotes from rankings. A recent resumption blocks the 30-minute scenario. The source and check time appear with the session. A provider can restrict the scheduled session but cannot open a holiday or extend a short day.

For one long-running process, `MARKET_HALT_CHECK=nasdaq` optionally checks the [Nasdaq Trader halt feed](https://www.nasdaqtrader.com/Trader.aspx?id=TradeHaltRSS) during regular hours when prices are requested. Check the [terms](https://www.nasdaqtrader.com/content/administrationsupport/agreementstrading/THRSSFeedTermsCond.pdf) first. The fixed request carries no quote credentials. The app coalesces requests and allows at most one attempt per 65 seconds, including failures. It uses the trade resumption field, ignores a return to quoting alone, and leaves the feed itself on the server. The RSS check is disabled on Vercel and Netlify. Use a shared authorized batch integration for multiple workers or serverless instances.

The optional status check expires after three minutes. If it fails or expires, the app keeps labeled prices, suppresses new scenarios and asks the reader to refresh. The browser never infers a resumption from elapsed time in the dialog. Without a configured check, the exchange links and published schedule remain available. Individual reports can lag or miss interruptions. Check [current halt notices](https://www.nasdaqtrader.com/trader.aspx?id=TradeHalts) directly.

### Optional indexes

The **Compare US indexes** disclosure uses the S&P 500 (`^GSPC`), Nasdaq Composite (`^IXIC`) and Dow Jones Industrial Average (`^DJI`). A licensed feed can include an `indices` array alongside its stock quotes in the same response if the display rights cover index levels. The application does not request additional symbols or switch to another provider when the field is absent. Supply each official series in points with its previous session’s level, actual timestamp and reported delay. The levels cannot be traded or counted in the stock list.

With the local experimental provider, expanding the comparison triggers `GET /api/market-indices`. This endpoint reads only the index metadata of a five-minute chart for each series. The requests run sequentially with one eight-second deadline, a 60-second cache, in-flight coalescing and the same upstream cooldown as stock quotes. Reopening the disclosure reuses the result in the update. Refreshing an expanded comparison explicitly requests an update. The separate lookup is disabled for private feeds and when the experimental provider is unavailable.

The index comparison uses the stock age rules while the market is open. A provider can timestamp an index value later than the closing auction. After-market timestamps on the last regular trading date are identified as historical and marked **timestamp after close**. No price is carried forward into the next session. Stale or unmatched index levels are withheld. Index returns and the tracked companies’ advance count use different universes and weightings.

### Limits and recovery

- The server coalesces in-flight requests and caches successful quote batches for 45 seconds. The Yahoo path requests one day at one-minute resolution with at most three active symbol requests and one shared deadline.
- General headline searches use a 60-second cache. Company searches use ten minutes. The selected mover alone can initiate a ticker-specific lookup when no relevant general headline is present. The browser reuses that result while the same update stays open.
- Caches and rate limits belong to one server process. The API allows 40 requests per IP in a minute. The server pauses a provider host after throttling, unavailability or access errors and honors longer `Retry-After` intervals. Multiple serverless instances do not share these limits. Use appropriate host-level limits for shared production quotas.
- Market responses carry `Cache-Control: no-store`. The service worker caches application assets only. The browser rechecks quote freshness locally without polling while the update is open. Trending checks for refreshed prices while visible. Provider failures do not affect paper balances, journal entries or lessons.

## How the update is calculated

[market-clock.js](public/market-clock.js) uses `America/New_York`, including daylight saving transitions. Regular hours are 9:30 a.m. to 4 p.m. Eastern, with published holidays and 1 p.m. early closes. Session coverage is 2025 through 2029, including the [NYSE Group announcement for 2027–29](https://ir.theice.com/press/news-details/2026/NYSE-Group-Announces-2027-2028-and-2029-Holiday-and-Early-Closings-Calendar/default.aspx). Outside that period, the app flags unverified hours and suppresses comparisons and scenarios. Unscheduled interruptions require a separate report as described above.

[market-context.js](public/market-context.js) validates the tracked universe and computes changes from price minus previous close. Percentage change divides that difference by the positive previous close. Each company counts once. Breadth is an unweighted count of advances, declines and unchanged stocks in this technology-heavy list. The median uses only comparable percentage changes. Recaps give the difference from that median in percentage points when three or more prices share a delay classification and their timestamps span at most five minutes. At most three names on each side appear in the ranked groups. A selected company outside those groups appears separately. When the provider supplies a valid session high and low, the range marker places the observed price between them. The distance to the nearer extreme is measured in dollars.

- The price timestamp drives freshness. `fetchedAt` only describes retrieval. During the regular session a comparable quote may be up to five minutes old plus the reported delay. Delayed quotes are labeled. A reported positive delay always blocks the scenario.
- Outside regular hours an observation from five minutes before to one minute after the most recent scheduled close can appear as historical. This accommodates closing-auction timestamps. Stale and undated quotes are excluded from ranking. Future prints are rejected.
- The server and browser independently suppress illustrations outside the regular session, with less than 30 minutes remaining, during the opening half hour or when the quote or history is too old. Data from a preceding session cannot fill an intraday gap. Before a complete window, after the last eligible start or outside trading hours, the outlook names the first scheduled time that could support 30 minutes of history. Data availability is still subject to provider and freshness checks.

### Observations and breadth

The server can return a valid `observed30m` trace without a scenario. It carries the true starting and ending timestamps and 31 normalized changes from the starting price, rounded to five decimal places for transmission. An isolated missing minute is `null`. There is no interpolation. A trace can describe the end of the last session, delayed data or the final 30 minutes of the day. The visual readout and the keyboard slider distinguish these cases. For lists, Trending uses a shared zero line and vertical scale across the visible charts. The detailed chart uses the selected company’s observed range.

If the regular window fails only the continuity or anchor rules but has two verified endpoints and at least 16 actual observations, the selected company can still show `partial30m`. The chart prints the count, leaves gaps blank and reports each missing point to keyboard and screen-reader users. These incomplete windows never enter the 30-minute ranking, breadth or scenario. The day comparison can remain useful.

Switching to **My watchlist** changes only the local membership of the comparison. The server never receives the watchlist, holdings or paper balances. The optional 30-minute breadth comparison requires at least three comparable traces with aligned end and price minutes and the same reported delay. Both changes count the very same companies. Opposite moves have strictly different signs for the two periods. A change of direction alone is not evidence of a continuing reversal.

The chart can mark a published release time from this calendar if it lies inside the observation window and no later than the quote. The marker opens that minute, even if it has a gap. It cannot tell whether the release happened on time or influenced the price.

### The next 30 minutes

The illustration starts at the quoted price and time. It describes conditional changes over 30 minutes. It has no calibrated probability or measured forecast accuracy.

1. Bin the latest one-minute observations by minute. A final intraminute provider update can replace the same minute's earlier print. Retain its real timestamp. This prevents the fractional minute in the latest print from excluding the 30-minute anchor.
2. Require at least 29 of 31 minute slots, exact 5-, 15- and 30-minute anchors and no consecutive missing minutes. Reject duplicate timestamps, out-of-order or future data, conflicting reported hours or day ranges, a quote differing by over a cent from a simultaneous price in the series, and bars older than five minutes or more than two minutes from the quote. Missing minutes are never filled with synthetic prices.
3. Compute `r(k) = ln(last / close[k minutes ago]) / k` for each horizon. The weighted per-minute trend is `0.50 r(5) + 0.30 r(15) + 0.20 r(30)`.
4. Let `v` be the square root of the sum of squared log changes between consecutive observations in that window. Retain 20% of the projected trend when all three windows agree with the weighted direction, 10% for two, and 4% otherwise. Limit the resulting 30-minute base log change `b` to `[-v/2, v/2]`. When quote and bar timestamps differ, withhold the illustration if the prices differ by more than a cent and the absolute log gap exceeds `v`. In that case the inputs are already further apart than the model’s stress scale.
5. Use log changes `b + v`, `b` and `b - v` for upside, base and downside. For each `x`, the dollar change is `price × expm1(x)`, the percentage change is `100 × expm1(x)` and the illustrative end price is `price × exp(x)`. Reject non-finite results, nonpositive end prices and case separation below one cent.

The UI subtracts the two prices rounded to displayed cents so a reader can reproduce each dollar change. Percentage changes retain the underlying unrounded prices.

**Earlier this session** reconstructs up to three earlier, non-overlapping half-hour outcomes using the same formula. At each start it uses only the 31 preceding minute observations including the start. It then compares the reconstructed base percentage with the following 30-minute change. Windows are aligned to the first session minute or completed interval, require every observation and exclude the newest unfinished minute. The table uses the provider’s minute labels. It reports mean absolute error in percentage points for both the reconstructed base and a zero-change comparison. This is a small retrospective on currently available bars, which can include revisions. It gives no evidence of future accuracy, probabilities or returns after costs. Nothing from the outcomes is used to tune the current case. For batch feeds, include up to 160 recent one-minute observations to support this comparison.

The client checks that the observation count, end timestamp and 5-, 15- and 30-minute changes agree with the normalized chart. It hides the scenario if those checks fail.

The outlook flags confirmed economic events and relevant company events inside the window. Date-only entries cannot trigger this flag. The calculation uses prices alone. It assumes similar liquidity and volatility. A new disclosure, halt, reversal, bad print or gap can invalidate that assumption. The side cases illustrate sensitivity. Prices can go well beyond them. This is an educational exercise, with no connection to order execution.

## Sources and calendar maintenance

Headlines use the existing Google News RSS integration. The broad feed searches for US stocks and the S&P 500, Nasdaq Composite or Dow Jones Industrial Average. It gives priority to broad US market headlines, selects up to two reports from the current or last regular session and the three hours after it, and favors distinct publishers before filling all five slots. Selection uses title and time heuristics. A story can contain analysis or opinion. The company endpoint accepts a tracked `symbol` only. The update, News and new Tutor searches show dated HTTPS reports from the previous five days. Single-company Tutor headline requests use the same symbol endpoint. Saved conversations keep their historical sources and dates. A ticker or company-name match is a relevance filter. The recap filters common price and profile directories and favors reporting over questions, predictions and price targets when there is a choice. It cannot establish the reason for a move. Publication time is compared with the selected quote and the regular session. When the feed contains both a session report published by the quote time and a more recent development, the recap presents them separately. On weekends a matching company report from regular trading can still appear among the five results. When possible the selection retains a recent concrete announcement alongside newer commentary. A clearly worded overnight announcement may appear next to coverage from the open session. These title patterns cannot verify an article. Topic-specific prompts suggest checks on deal terms, guidance or legal status. The company page and [SEC EDGAR](https://www.sec.gov/edgar/search/) are independent primary-source checks. The 12 SEC identifiers were matched to the [official ticker mapping](https://www.sec.gov/files/company_tickers.json) on December 28, 2026. Opening a filing page is a user action. The app does not request filings in the background.

A journal draft contains an editable study question, date and time, public link references and an uncertainty prompt. It does not copy provider prices, headlines or raw bars into the journal. The draft stays unsaved until the learner saves it. Generated source lines are stored as ordinary text in the version 1 plan field, can be edited as text, and display the destination host. Reopening the current update uses a new lookup and never claims to reconstruct the old feed.

The maintained schedule contains actual announced dates, with no recurrence inferred. It shows the next occurrence of each covered series and company within 90 days. Entries with a verified time expire when the event begins. A date without a confirmed start time appears as date only and drops from upcoming items when that Eastern date begins. Confirm schedules on the original sites and update [market-clock.js](public/market-clock.js) and [calendar tests](tests/market-data.test.js) together when dates change.

Calendar downloads generate a local RFC 5545 file. Timed events are converted from Eastern time to UTC. Date-only items stay all-day entries. Each event has a source URL and no alarm, recurrence or invented duration. A downloaded file cannot track subsequent schedule changes.

- [Nasdaq holidays](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule) and [NYSE trading hours](https://www.nyse.com/trade/hours-calendars).
- [Census Bureau advance indicators](https://www.census.gov/econ/indicators/release_schedule.html) and [Dallas Fed Texas Manufacturing Outlook Survey](https://www.dallasfed.org/research/surveys/tmos) from December 2026 through December 2027. The latter begins publishing at 9:30 a.m. Central, displayed as 10:30 a.m. Eastern.
- [BLS 2026 calendar](https://www.bls.gov/schedule/2026/home.htm) and [BLS 2027 calendar](https://www.bls.gov/schedule/2027/home.htm) for the Employment Situation, Consumer Price Index and Job Openings and Labor Turnover Survey.
- [Federal Reserve meeting calendar](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) for meeting start dates, some tentative, and the [December 2026 release calendar](https://www.federalreserve.gov/newsevents/2026-december.htm) for the December 30 minutes.
- [JPMorganChase fourth-quarter 2026 earnings call](https://www.jpmorganchase.com/ir/news/2026/jpmc-to-host-fourth-quarter-and-full-year-2026-earnings-call) and [published 2027 schedule](https://www.jpmorganchase.com/ir/news/2026/jpmc-updates-2027-earnings-release-date-info).
- [Broadcom dividend payment and record date](https://investors.broadcom.com/news-releases/news-release-details/broadcom-inc-announces-fourth-quarter-and-fiscal-year-2026), [AMD at CES](https://www.amd.com/en/corporate/events/ces.html), [NVIDIA investor Q&A](https://investor.nvidia.com/events-and-presentations/events-and-presentations/event-details/default.aspx) and [Netflix earnings interview](https://ir.netflix.net/investor-news-and-events/financial-releases/press-release-details/2026/Netflix-to-Announce-Fourth-Quarter-2026-Financial-Results/default.aspx). Company times announced in Pacific time are displayed in Eastern time. Other companies retain direct investor relations links until specific dates are verified.
