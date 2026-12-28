(function () {
    "use strict";

    const firstSession = Date.UTC(2024, 0, 1) / 1000;
    const secondsPerDay = 86400;
    const sessionCount = 30;
    const averagePeriod = 5;
    const priceFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    const volumeFormat = new Intl.NumberFormat("en-US");

    function buildSampleBars(symbol, referencePrice, sampleChange) {
        let seed = 1;
        for (const character of symbol) {
            seed = (Math.imul(seed, 31) + character.charCodeAt(0)) >>> 0;
        }
        function random() {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 4294967296;
        }

        let previousClose = Math.round(referencePrice * 100);
        const bars = Array.from({ length: sessionCount }, (_, index) => {
            const open = Math.max(1, Math.round(previousClose * (0.992 + random() * 0.016)));
            const close = Math.max(1, Math.round(open * (0.966 + random() * 0.068)));
            const high = Math.round(Math.max(open, close) * (1.003 + random() * 0.018));
            const low = Math.max(1, Math.round(Math.min(open, close) * (0.979 + random() * 0.018)));
            const volume = Math.round(50000 + random() * 500000 + Math.abs(close / open - 1) * 6000000);
            previousClose = close;
            return {
                time: firstSession + index * secondsPerDay,
                open: open / 100,
                high: high / 100,
                low: low / 100,
                close: close / 100,
                volume
            };
        });

        // Keep the seeded pattern and end the fictional series at the paper
        // quote. Only the practice price and change can set these two anchors.
        if (Number.isFinite(sampleChange) && sampleChange > -100) {
            const cents = value => Math.max(1, Math.round(value * 100)) / 100;
            const penultimate = cents(referencePrice / (1 + sampleChange / 100));
            const scale = penultimate / bars.at(-2).close;
            for (const bar of bars) {
                for (const key of ["open", "high", "low", "close"]) bar[key] = cents(bar[key] * scale);
            }
            const final = bars.at(-1);
            final.close = cents(referencePrice);
            final.high = Math.max(final.high, final.close);
            final.low = Math.min(final.low, final.close);
        }
        return bars;
    }

    function buildMovingAverage(bars) {
        let total = 0;
        return bars.flatMap(({ time, close }, index) => {
            total += close;
            if (index >= averagePeriod) total -= bars[index - averagePeriod].close;
            return index >= averagePeriod - 1 ? [{ time, value: total / averagePeriod }] : [];
        });
    }

    function sessionNumber(time) {
        return Math.round((time - firstSession) / secondsPerDay) + 1;
    }

    let libraryRequest;
    let importAttempts = 0;
    function loadLibrary() {
        if (!libraryRequest) {
            // A failed module fetch is remembered by browsers for the document's lifetime.
            const path = importAttempts ? `/vendor/lightweight-charts.js?retry=${importAttempts}` : "/vendor/lightweight-charts.js";
            importAttempts++;
            libraryRequest = import(path).catch(error => {
                libraryRequest = null;
                throw error;
            });
        }
        return libraryRequest;
    }

    class StudyChartPanel {
        constructor(root, template, requestLibrary = loadLibrary) {
            this.root = root;
            this.template = template;
            this.requestLibrary = requestLibrary;
            this.symbolLabel = root.querySelector("[data-study-symbol]");
            root.addEventListener("toggle", () => this.render());
        }

        setStock(stock) {
            if (!stock) return;
            this.stock = stock;
            if (this.symbolLabel.textContent !== stock.symbol) this.symbolLabel.textContent = stock.symbol;
            this.render();
        }

        isVisible() {
            return this.root.open && this.root.getClientRects().length > 0;
        }

        mount() {
            this.root.appendChild(this.template.content.cloneNode(true));
            const find = name => this.root.querySelector(`[data-study-${name}]`);
            this.canvas = find("canvas");
            this.status = find("status");
            this.actions = find("actions");
            this.reset = find("reset");
            this.averageToggle = find("average");
            this.retry = find("retry");
            this.summary = find("summary");
            this.rows = find("rows");
            this.caption = find("caption");
            this.reset.addEventListener("click", () => this.chart?.timeScale().fitContent());
            this.averageToggle.addEventListener("change", () => this.average?.applyOptions({ visible: this.averageToggle.checked }));
            this.retry.addEventListener("click", () => {
                this.failed = false;
                this.render();
            });
        }

        render() {
            if (!this.stock || !this.isVisible()) return;
            if (!this.canvas) this.mount();
            const stockKey = `${this.stock.symbol}:${this.stock.price}:${this.stock.change}`;
            if (this.stockKey !== stockKey) {
                this.stockKey = stockKey;
                this.bars = buildSampleBars(this.stock.symbol, this.stock.price, this.stock.change);
                this.averages = buildMovingAverage(this.bars);
                this.renderTable();
                this.showBar(this.bars.at(-1));
                if (this.chart) {
                    try {
                        this.setSeriesData();
                    } catch {
                        this.showFallback();
                    }
                }
            }
            if (!this.chart && !this.loading && !this.failed) void this.draw();
        }

        renderTable() {
            const doc = this.root.ownerDocument;
            const rows = doc.createDocumentFragment();
            this.bars.forEach((bar, index) => {
                const row = doc.createElement("tr");
                const session = doc.createElement("th");
                session.scope = "row";
                session.textContent = String(index + 1);
                row.appendChild(session);
                const average = this.averages[index - averagePeriod + 1];
                const prices = [bar.open, bar.high, bar.low, bar.close].map(value => priceFormat.format(value));
                const values = [...prices, volumeFormat.format(bar.volume), average ? priceFormat.format(average.value) : "—"];
                for (const value of values) {
                    const cell = doc.createElement("td");
                    cell.textContent = value;
                    row.appendChild(cell);
                }
                rows.appendChild(row);
            });
            this.caption.textContent = `${this.stock.symbol} simulated sessions`;
            this.rows.replaceChildren(rows);
        }

        showBar(bar) {
            this.summary.textContent = `Session ${sessionNumber(bar.time)} · Open ${priceFormat.format(bar.open)} · High ${priceFormat.format(bar.high)} · Low ${priceFormat.format(bar.low)} · Close ${priceFormat.format(bar.close)} · Volume ${volumeFormat.format(bar.volume)}`;
        }

        async draw() {
            this.loading = true;
            this.status.hidden = false;
            this.status.textContent = "Loading interactive chart…";
            if (this.root.ownerDocument.activeElement === this.retry) this.status.focus();
            this.retry.hidden = true;
            try {
                const { createChart, CandlestickSeries, HistogramSeries, LineSeries } = await this.requestLibrary();
                if (!this.isVisible()) return;
                this.canvas.hidden = false;
                this.chart = createChart(this.canvas, {
                    autoSize: true,
                    handleScroll: { mouseWheel: false, vertTouchDrag: false },
                    handleScale: { mouseWheel: false },
                    rightPriceScale: { scaleMargins: { top: 0.1, bottom: 0.25 } },
                    timeScale: { tickMarkFormatter: time => `S${sessionNumber(time)}` },
                    localization: { timeFormatter: time => `Session ${sessionNumber(time)}` }
                });
                this.candles = this.chart.addSeries(CandlestickSeries, { borderVisible: false, priceLineVisible: false });
                this.volume = this.chart.addSeries(HistogramSeries, {
                    priceScaleId: "study-volume",
                    priceFormat: { type: "volume" },
                    priceLineVisible: false,
                    lastValueVisible: false
                });
                this.chart.priceScale("study-volume").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
                this.average = this.chart.addSeries(LineSeries, {
                    lineWidth: 2,
                    visible: this.averageToggle.checked,
                    priceLineVisible: false,
                    lastValueVisible: false
                });
                this.chart.subscribeCrosshairMove(({ time }) => {
                    this.showBar(this.bars[sessionNumber(time) - 1] || this.bars.at(-1));
                });
                this.setSeriesData();
                this.actions.hidden = false;
                if (this.root.ownerDocument.activeElement === this.status) this.reset.focus();
                this.status.hidden = true;
            } catch {
                this.showFallback();
            } finally {
                this.loading = false;
            }
        }

        setSeriesData() {
            this.candles.setData(this.bars);
            this.average.setData(this.averages);
            this.applyTheme();
            this.chart.timeScale().fitContent();
        }

        applyTheme() {
            if (!this.chart) return;
            const colors = getComputedStyle(this.root);
            const color = name => colors.getPropertyValue(`--${name}`).trim();
            const up = color("green");
            const down = color("red");
            this.chart.applyOptions({
                layout: { background: { type: "solid", color: color("panel") }, textColor: color("text") },
                grid: { vertLines: { color: color("border") }, horzLines: { color: color("border") } },
                rightPriceScale: { borderColor: color("border") },
                timeScale: { borderColor: color("border") }
            });
            this.candles.applyOptions({ upColor: up, downColor: down, wickUpColor: up, wickDownColor: down });
            this.average.applyOptions({ color: color("accent2") });
            this.volume.setData(this.bars.map(bar => ({
                time: bar.time,
                value: bar.volume,
                color: `${bar.close >= bar.open ? up : down}88`
            })));
        }

        showFallback() {
            this.chart?.remove();
            this.chart = null;
            this.candles = null;
            this.average = null;
            this.volume = null;
            this.failed = true;
            this.canvas.hidden = true;
            this.canvas.replaceChildren();
            this.actions.hidden = true;
            this.status.hidden = false;
            this.status.textContent = "Interactive chart unavailable. You can still read the simulated session data below.";
            this.retry.hidden = false;
            if (this.root.ownerDocument.activeElement === this.status) this.retry.focus();
        }
    }

    if (typeof module === "object" && module.exports) {
        module.exports = { buildSampleBars, buildMovingAverage, StudyChartPanel };
        return;
    }

    const panels = new Map();
    window.StudyChart = {
        buildSampleBars,
        setStock(id, stock) {
            if (!panels.has(id)) {
                const root = document.getElementById(id);
                const template = document.getElementById("studyChartContent");
                if (!root || !template) return;
                panels.set(id, new StudyChartPanel(root, template));
            }
            panels.get(id).setStock(stock);
        },
        refreshTheme() {
            for (const panel of panels.values()) {
                try {
                    panel.applyTheme();
                } catch {
                    panel.showFallback();
                }
            }
        }
    };
})();
