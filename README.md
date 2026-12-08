# Turbo Stocks 1.6.1

Turbo Stocks is a financial education and paper-trading application. Paper trades use fixed educational sample prices; they do not access a brokerage or use market-provider prices. Existing lessons and saved lesson IDs, branding, themes, charts, news study tools, community tools, OCR, and the optional on-device tutor are retained.

## Run in VS Code

1. Install [Node.js 20 or later](https://nodejs.org/) and [Visual Studio Code](https://code.visualstudio.com/).
2. Get the source from the GitHub repository (**Code → Download ZIP**) or use the complete project ZIP. Extract it, then use **File → Open Folder** to open the project root: the folder containing `package.json`, `backend.js`, and `public/`. In this repository that is the repository root; do not open the archived legacy source folder.
3. Choose **Terminal → New Terminal** and run:

   ```sh
   npm ci
   npm run check
   npm test
   npm start
   ```

4. Open `http://localhost:3000` in a browser. To use another port in PowerShell, run `$env:PORT='3100'` before `npm start`, then open `http://localhost:3100`. The server prints its configured URL in the terminal. Stop it with **Ctrl+C**.

Do not open `public/index.html` by double-clicking it: the server is needed for API requests, Web Crypto, and service-worker registration. `npm ci` installs the dependencies listed in the lockfile. The ZIP intentionally does not contain `node_modules` or secrets.

## Use the app

- Search stocks, lesson titles/descriptions, and page names from the header. Press **Enter** to open the first match or use **↑/↓** and **Enter** to choose a result. **Escape** dismisses results; **×** clears the query. Search results announce their count, and opening a page moves keyboard focus into its content.
- Page shortcuts continue keyboard focus in their destination when their old page or popup disappears. Visible navigation controls keep their focus.
- Dialogs isolate background controls and keep Tab navigation inside the most recently opened dialog. **Escape** closes that dialog and returns focus to its opener. Closing an older dialog preserves focus in a newer one; background scrolling pauses while a dialog is open.
- A signed-in profile menu announces whether it is open, focuses its first action, and closes with **Escape** or when keyboard focus leaves it.
- **Escape** also closes the quick tutor and returns focus to **Ask AI**; closing it keeps your unfinished prompt.
- The responsive layout now has a compact phone dashboard, four simulated-account metrics, a five-item bottom bar, and a “More” menu for Trending, News, Tutor, Community Pulse, and tools. The phone header keeps search, theme, and profile controls on separate, reachable rows. Tablet and desktop keep their wider layouts.

- The home-page **Daily market update** opens on demand and shows recent news headlines with source links, a timestamped top-mover snapshot, and a limited-sample summary. Its status reports quote and headline availability separately. Movers include observed dollar and percentage change since provider-reported previous close and, when fresh intraday bars are available, a cautious 30-minute scenario blending 5-, 15-, and 30-minute direction. It shows an estimated dollar and percent move plus an illustrative recent-volatility range. This heuristic is not backtested and does not establish forecast accuracy; paper-trading prices remain separate fixed samples.

- The refreshed home page leads with a dimensional, illustrative chart-study stage and floating lesson/practice cards, then the real learning loop: lessons, chart study, simulated practice, and portfolio review. Each preview step opens its working app section. The style stays readable across dark/light themes and mobile widths.

- Search company symbols and open a stock detail view. Sort the watchlist by saved order, symbol, sample price, or sample change. Open **Simulated study chart** in Markets or from the paper order area to explore simulated daily candles, volume, and a moving average. The chart uses reproducible sample data for learning. The chart's data table provides the same values without needing a canvas.
- Place fractional paper orders after reviewing estimated cost/proceeds, buying power, and (for sales) realized P/L. Position prices are fixed samples; no fees, spreads, slippage, market hours, short selling, or real execution are modeled.
- Review positions, cost basis, realized and unrealized P/L, and filter trade history by symbol, side, and date range. Long histories can render just the rows near the scroll position or use a paged list. CSV export includes all matching trades and neutralizes spreadsheet formula cells.
- Open **Portfolio → Study journal** to record evidence and review your practice. In **Markets**, choose **Study in journal** from a company’s details to start with that company selected. Search saved entries by ticker, company name, or keywords, and narrow the results with **To review** or **Reviewed**. Each local demo profile and the guest workspace have separate entries. The journal is included in browser backups.
- Export a private browser backup from **Portfolio → Trade history**. Import accepts Turbo Stocks format version 1 JSON up to 10 MB, validates it, displays the replacement scope, and asks before replacing Turbo Stocks browser data. A valid backup can replace damaged profiles. Importing an empty backup has a separate removal warning. Keep backups private because they can contain local profile names, email addresses, password hashes, trades, notes, and progress.
- Demo profiles and saved app data remain in the current browser's IndexedDB workspace. A legacy localStorage copy is retained for migration and recovery. They are not secure online accounts and do not sync. Switching devices, browser profiles, or site origins does not move data. Sign out before sharing a device.
- Portfolio explains cost basis, realized and unrealized profit or loss, and cash-inclusive allocation. Position concentration shows the largest holding as a percentage of invested holdings and of the full account, including virtual cash. Open **Study shared risks** for a lesson on correlation and concentration.
- In Academy, group paths by topic or by difficulty. Beginner, Intermediate, and Advanced reuse the same saved lesson progress. The Advanced path includes a guided partial paper sale and a shared-exposure scenario. The exercise starts each attempt with its own $200 practice balance and explains the cash, position value and profit or loss after the orders. Search lessons by topic. Quiz questions have named answer groups, compact radios with large tappable labels, and announced results with the correct answer and an explanation. Delayed saves preserve keyboard position without interrupting a newer control or dialog.
- Tutor replies identify the built-in study guide, optional on-device model, sourced headlines, or a calculated paper snapshot. Ask “another example?” after a study question to keep the topic. Answer a practice quiz with A through D, or type “cancel quiz.” The main and quick tutors share their conversation. Turning on **Remember tutor chat** saves the reply labels and headline links in this browser.
- Embedded TradingView charts are external. If they fail or take too long, the app displays a recovery message while fixed-price paper trading remains available.

Browser saves load an authoritative IndexedDB snapshot and commit a revision-checked replacement in an atomic readwrite transaction. A shared Web Lock coordinates confirmations and related edits; IndexedDB remains the source of truth even when a renderer's localStorage cache is stale. Account/profile changes, completed messages, success feedback, and draft clearing publish only after the transaction completes. A failed legacy-cache mirror warns without undoing the committed save.

Existing raw browser records migrate on first initialization without changing profile/lesson IDs or the version-1 backup format. Backup export downloads current authoritative values and offers separate links for preserved legacy or recovery copies. Available divergent copies are retained rather than merged automatically or silently discarded. Older running versions cannot commit to this authority; close older Turbo Stocks tabs before editing in the updated app. Accessible legacy copies from those clients can be exported for review. The service worker waits for older clients to close before activating the new shell and does not reset local data.

Editing/import requires IndexedDB and Web Locks on HTTPS (localhost also works). If storage is unavailable or denied, the app keeps available data readable/exportable and allows study, the built-in tutor, and theme changes for this tab. An unavailable database may hide newer authoritative saves until site storage is allowed again; the fallback explicitly identifies its available copy. It never seeds an empty authoritative workspace while existing legacy storage is unreadable. Read-only exports without coordination are best-effort snapshots.

## Tests and checks

Run `npm run check` for JavaScript syntax checks and `npm test` for automated tests. The tests cover paper arithmetic and reconciliation, fractions, validation, blocked/quota storage behavior, profiles and stale tabs, tutor/provider failure handling, backup import, navigation and inline handlers, mobile navigation markup and responsive rules, server routes/provider errors/rate limits, the Netlify function adapter, the Vercel Express entry point, and simulated service-worker cache rules. [Changes and test results](CHANGES-AND-TESTS.md)

The browser bundles in `public/vendor/` ship with the project. Run `npm run build:vendor` after installing the pinned development dependencies to regenerate them. Both components load from the app's own origin. Attribution and license files are included in `public/vendor/`. [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) and [TanStack Virtual](https://github.com/TanStack/virtual)

On November 30, 2026, syntax checks and all **150 tests** passed. Rendered Chrome checks covered the journal on desktop and at 320 and 390 CSS pixels, reload and cross-tab updates, startup recovery, independent briefing responses and retry, and an offline journal save. A browser upgrade from the previous release retained a fractional paper trade and its cash balance on an offline reload. The built-in tutor passed a worked follow-up, quiz continuity, saved headline links, and a phone-width quick tutor check. Provider fixtures used synthetic data. Physical devices, GPU model downloads and inference, and OCR remain outside this pass.

The frontend tests use a minimal simulated DOM, a controlled transactional authority, and lock callbacks; service-worker unit tests use a simulated worker. Server-route tests use an actual local HTTP server. On November 21, 2026, syntax checks and all **118 tests** passed. Separate Chromium checks exercised ordered native-lock/IndexedDB races with reload, aborted and delayed native commits across account/profile/quiz/notes/tutor/import flows, retained drafts, cache-mirror quota, divergent recovery copies, and denied storage. Independent authority/integration checks covered CAS conflicts, atomic migration, malformed-envelope exports, and auth presentation ownership. An actual service-worker update waited for old clients to close, activated the new cache, preserved local data and unrelated caches, and reloaded the updated shell offline. These browser checks used isolated fixed-price fixtures and blocked external requests. Physical devices, screen-reader speech, live providers, a hosting deployment, GPU model inference, and OCR downloads were not verified in this pass. The mover scenario remains an unbacktested heuristic. See [CHANGES-AND-TESTS.md](CHANGES-AND-TESTS.md) for exact results and limitations.

## Deploy on Vercel from GitHub (when you are ready)

The Vercel entry point and configuration are included. The GitHub project is [TurboTwitch0/TurboStocks](https://github.com/TurboTwitch0/TurboStocks), and its production site is [turbostocks.vercel.app](https://turbostocks.vercel.app). Vercel's Express integration detects the root [`index.js`](index.js), which imports Express and exports the existing application. Vercel runs it as a serverless Express function; frontend files in `public/` are served by Vercel as static assets. The `/api/...` URLs in the frontend remain unchanged. Vercel's current Express guide notes that `express.static()` does not serve deployed assets, so keep the site's assets under `public/`.

1. Extract the ZIP and open the extracted project folder in VS Code. Push the extracted files at the repository root: Vercel does not extract an uploaded ZIP. In **Source Control**, choose **Initialize Repository**, commit the project, and select **Publish to GitHub**. Or push the project to a GitHub repository you already own. Do not publish personal backups, `.env` files, or `node_modules`; the included `.gitignore` excludes these and `.vercel/`.
2. In Vercel, select **Add New → Project**, connect GitHub if prompted, and **Import** this repository. Use the project root as the Root Directory. `vercel.json` explicitly selects Express, including for projects previously configured as static sites; leave Build Command and Output Directory at their defaults. The included `package-lock.json` lets Vercel install the dependencies. No API keys are required for deployment.
3. Select **Deploy**. Vercel creates preview deployments for other branch pushes and deploys the configured production branch (typically `main`). A push to GitHub triggers a new deployment. Check Vercel's build log, then open the deployment URL.
4. Verify the homepage and these routes: `/health`, `/api/search?q=education`, and `/api/trending-stocks`. Provider endpoints can fail when upstream services are unavailable; paper trading uses separate fixed educational sample prices. Optionally set `LIVE_DATA=false` in Vercel Project Settings → Environment Variables to disable backend news and provider quote requests, then redeploy.

The Express app is one serverless function with a 30-second configured maximum. External requests abort after 8 seconds. In-memory provider caches, pending-request coalescing, and request counters are per-instance and best-effort: serverless cold starts and multiple instances do not share them, so they are not durable caching or strong abuse protection. Profiles and trading data remain in each browser's IndexedDB workspace, with a best-effort legacy cache, and do not sync between devices. The configuration also applies security headers to static assets and prevents stale service-worker scripts from being cached by the browser.

To run Vercel's local development environment, install the Vercel CLI (`npm install --global vercel`) and run `vercel dev` from the project folder. The ordinary local app still starts with `npm start`.

Review Vercel's current [Express deployment guide](https://vercel.com/docs/frameworks/backend/express), [Git deployments](https://vercel.com/docs/git), [Node.js versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), and [Function duration limits](https://vercel.com/docs/functions/configuring-functions/duration) before changing hosting settings.

## Deploy on Netlify (when you are ready)

Deployment files are prepared; this project has **not** been published.

1. In VS Code, open **Source Control**, choose **Initialize Repository**, then commit the extracted project folder. Create a private GitHub repository and use **Publish to GitHub**. Do not commit personal backups, `.env` files, or `node_modules`.
2. Sign in to Netlify, select **Add new site → Import an existing project**, connect GitHub, and select that repository. The included [`netlify.toml`](netlify.toml) sets the publish directory to `public`, the Functions directory to `netlify/functions`, and rewrites existing `/api/...` URLs to the Express function. No frontend URL changes are needed.
3. Keep the build command blank. The included `netlify.toml` supplies the `public` publish directory and function settings. Set Node.js 20 or later for the runtime if Netlify offers a version setting. Choose **Deploy site** and check the deploy log for successful function bundling.
4. Open the assigned HTTPS site URL and verify the pages, `/api/search?q=education`, and `/api/trending-stocks`. Provider requests may fail; the app must still leave sample-price paper trading usable. Set `LIVE_DATA=false` in the site's **environment variables** if you want to disable server news/quote routes, then redeploy. Netlify configuration-file variables are not exposed to Functions, so set that value in the Netlify UI instead.

To check the Netlify rewrite and Functions locally before connecting a site, install the Netlify CLI in a terminal with `npm install --global netlify-cli`, then run `netlify dev` in the project folder. Netlify documents this as the local environment that applies redirects and serves Functions. This project does not bundle the CLI as a runtime dependency.

The Express adapter uses `serverless-http`. Netlify synchronous functions have a 60-second execution limit and a 6 MB buffered request/response limit under current defaults. Provider fetches abort after 8 seconds. The app's in-memory news/quote caches, pending-request coalescing, and basic rate counter are instance-local and best-effort: they reset on cold starts, and do not provide shared cache or reliable abuse prevention across concurrent instances. Netlify's function runtime serves API requests; the Netlify CDN serves static assets. Review Netlify's current [Express deployment guide](https://docs.netlify.com/build/frameworks/framework-setup-guides/express/), [Function configuration](https://docs.netlify.com/build/functions/configuration/), and [environment-variable guidance](https://docs.netlify.com/build/functions/environment-variables/) before deployment because hosting defaults can change.

## AI, news, and data boundaries

- The built-in tutor's lesson/rule responses work without paid APIs, keys, or credits. The optional Qwen local model uses WebLLM on compatible WebGPU devices and needs a one-time model download and sufficient GPU memory; downloads and inference can fail or be unavailable. Model text is generated, not sourced financial advice. Answer labels distinguish built-in guidance, local generation, linked news, and local paper calculations.
- Use **Find market headlines** for Google News RSS results and source links. The tutor displays the provider’s headline text separately from model answers. Ordinary teaching prompts use the local guide or optional model. Check the publication date and the linked report when reviewing a headline.
- The experimental quote endpoint uses an unofficial Yahoo Finance integration. Yahoo’s published policy prohibits redistributing its data. Public use requires a feed with the appropriate redistribution permission. Set `LIVE_DATA=false` to disable both backend quote and headline requests. TradingView widgets get their data separately. [Yahoo Finance data policy](https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html)
- Image study extracts text with OCR only. It does not interpret candlestick shapes or understand images.
- The app's local demo profiles are not backend accounts. Secure accounts and cross-device synchronization are not implemented.

## Prioritized roadmap after release one

| Priority | Feature and benefit | Dependencies | Complexity | Security and cost |
| --- | --- | --- | --- | --- |
| 1 | Extend the current position concentration view to explain shared exposures | Curated company metadata and reviewed grouping rules | Medium | Explain the limits of each grouping. Local curated data has no recurring service cost. |
| 2 | Link the existing study journal to individual paper trades | Stable trade IDs and compatible backup validation | Medium | Keep notes scoped to each local profile. Local-only links add no service cost. |
| 3 | Company comparisons using sourced, comparable information | Permitted data source, aligned reporting periods/currencies, citations and update dates | High | Attribution and source quality need review; likely recurring data/API cost |
| 4 | Secure backend accounts and cross-device synchronization | Identity provider, database, migrations, recovery, privacy and deployment design | High | Requires authorization, secure sessions, encryption, retention and incident response; recurring infrastructure costs |
| 5 | Documented, permitted market/news sources | Provider due diligence, source labels, attribution, limits and monitoring | Medium–High | License and commercial-use review; recurring provider or usage costs may apply |


