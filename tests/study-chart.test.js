const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSampleBars, buildMovingAverage, StudyChartPanel } = require('../public/study-chart');
const { harness } = require('./frontend-harness.cjs');

function chartDom() {
    const doc = {};
    function element() {
        const events = new Map();
        return {
            textContent: '',
            children: [],
            hidden: true,
            addEventListener(name, handler) { events.set(name, handler); },
            dispatch(name) { events.get(name)(); },
            appendChild(child) { this.children.push(child); },
            replaceChildren(...children) { this.children = children; },
            focus() { doc.activeElement = this; }
        };
    }
    const nodes = Object.fromEntries(['symbol', 'canvas', 'status', 'actions', 'reset', 'average', 'retry', 'summary', 'rows', 'caption'].map(key => [key, element()]));
    const root = Object.assign(element(), {
        ownerDocument: doc,
        open: false,
        visible: true,
        getClientRects() { return this.visible ? [1] : []; },
        querySelector(selector) { return nodes[selector.slice('[data-study-'.length, -1)]; }
    });
    doc.createDocumentFragment = element;
    doc.createElement = element;
    const template = { content: { cloneNode: element } };
    const tableRows = () => nodes.rows.children[0]?.children;
    return { root, template, nodes, tableRows, doc };
}

function chartLibrary() {
    const series = {};
    const state = { created: 0, fits: 0, removed: 0 };
    const createChart = () => {
        state.created++;
        return {
            addSeries(type) {
                const instance = { setData(data) { this.data = data; }, applyOptions(options) { Object.assign(this, options); } };
                series[type] = instance;
                return instance;
            },
            priceScale: () => ({ applyOptions() {} }),
            timeScale: () => ({ fitContent() { state.fits++; } }),
            subscribeCrosshairMove(handler) { state.onCrosshair = handler; },
            applyOptions(options) { state.options = options; },
            remove() { state.removed++; }
        };
    };
    return { state, series, library: { createChart, CandlestickSeries: 'candles', HistogramSeries: 'volume', LineSeries: 'average' } };
}

const waitForDraw = () => new Promise(resolve => setImmediate(resolve));

test('fictional OHLC and volume are stable by symbol and remain positive and chronological', () => {
    const bars = buildSampleBars('AAPL', 185.23);
    assert.deepEqual(bars, buildSampleBars('AAPL', 185.23));
    assert.notDeepEqual(bars, buildSampleBars('MSFT', 185.23));
    assert.equal(bars.length, 30);
    assert.ok(bars.some(bar => bar.close > bar.open));
    assert.ok(bars.some(bar => bar.close < bar.open));
    for (const [index, bar] of bars.entries()) {
        assert.ok(bar.high >= Math.max(bar.open, bar.close));
        assert.ok(bar.low <= Math.min(bar.open, bar.close));
        assert.ok(bar.low > 0);
        assert.ok(Number.isInteger(bar.volume) && bar.volume > 0);
        if (index > 0) assert.equal(bar.time - bars[index - 1].time, 86400);
    }
    assert.ok(buildSampleBars('LOW', 0.01).every(bar => bar.low >= 0.01));
});

test('all practice series end at the fixed paper quote and match the displayed daily change', () => {
    const app = harness();
    for (const {symbol, price, change} of app.run("Object.values(stocks)")) {
        const bars = buildSampleBars(symbol, price, change);
        assert.equal(bars.at(-1).close, price, symbol);
        assert.equal(((price / bars.at(-2).close - 1) * 100).toFixed(2), change.toFixed(2), symbol);
        assert.ok(bars.every(bar => bar.low > 0 && bar.high >= Math.max(bar.close, bar.open)
            && bar.low <= Math.min(bar.close, bar.open)), symbol);
    }
});

test('the five-session average starts at session five and only uses trailing closes', () => {
    const bars = Array.from({ length: 7 }, (_, index) => ({ time: index + 1, close: index + 1 }));
    assert.deepEqual(buildMovingAverage(bars), [{ time: 5, value: 3 }, { time: 6, value: 4 }, { time: 7, value: 5 }]);
});

test('opening a chart exposes the full data table before the renderer, with retry after a library failure', async t => {
    const { root, template, nodes, tableRows, doc } = chartDom();
    const renderer = chartLibrary();
    const colors = { green: '#117755', red: '#aa3344', panel: '#101827', text: '#eeeeff', border: '#27364c', accent2: '#8cc5ff' };
    const previousComputedStyle = globalThis.getComputedStyle;
    globalThis.getComputedStyle = () => ({ getPropertyValue: property => colors[property.slice(2)] });
    t.after(() => { globalThis.getComputedStyle = previousComputedStyle; });
    let requests = 0;
    const panel = new StudyChartPanel(root, template, async () => {
        if (++requests === 1) throw new Error('module unavailable');
        return renderer.library;
    });
    panel.setStock({ symbol: 'AAPL', price: 185.23 });
    assert.equal(requests, 0);
    assert.equal(root.children.length, 0);

    root.open = true;
    root.dispatch('toggle');
    assert.equal(tableRows().length, 30);
    assert.equal(nodes.caption.textContent, 'AAPL simulated sessions');
    assert.match(nodes.status.textContent, /Loading/);
    await waitForDraw();
    assert.match(nodes.status.textContent, /unavailable/);
    assert.equal(nodes.retry.hidden, false);
    assert.equal(nodes.canvas.hidden, true);
    assert.equal(tableRows().length, 30);

    nodes.retry.focus();
    nodes.retry.dispatch('click');
    await waitForDraw();
    assert.equal(renderer.state.created, 1);
    assert.equal(nodes.canvas.hidden, false);
    assert.equal(nodes.actions.hidden, false);
    assert.equal(doc.activeElement, nodes.reset);
    assert.equal(renderer.series.candles.data.length, 30);
    assert.equal(renderer.series.volume.data.length, 30);
    assert.equal(renderer.series.average.data.length, 26);
    nodes.average.checked = true;
    nodes.average.dispatch('change');
    assert.equal(renderer.series.average.visible, true);
    renderer.state.onCrosshair({ time: renderer.series.candles.data[1].time });
    assert.match(nodes.summary.textContent, /^Session 2 · Open/);
    nodes.reset.dispatch('click');
    assert.equal(renderer.state.fits, 2);

    panel.setStock({ symbol: 'MSFT', price: 430.52 });
    assert.equal(nodes.caption.textContent, 'MSFT simulated sessions');
    assert.equal(renderer.state.created, 1);
    assert.deepEqual(renderer.series.candles.data, buildSampleBars('MSFT', 430.52));
    colors.panel = '#ffffff';
    panel.applyTheme();
    assert.equal(renderer.state.options.layout.background.color, '#ffffff');
});

test('leaving the page while the renderer loads does not mount a hidden chart', async () => {
    const { root, template, nodes } = chartDom();
    const renderer = chartLibrary();
    let finish;
    const panel = new StudyChartPanel(root, template, () => new Promise(resolve => { finish = resolve; }));
    panel.setStock({ symbol: 'AAPL', price: 185.23 });
    root.open = true;
    root.dispatch('toggle');
    root.visible = false;
    finish(renderer.library);
    await waitForDraw();
    assert.equal(renderer.state.created, 0);
    assert.equal(nodes.canvas.hidden, true);
});

test('Markets and the paper order each pass their own selection to the study chart', () => {
    const app = harness();
    const selected = new Map();
    app.context.StudyChart = { setStock: (panel, stock) => selected.set(panel, stock?.symbol) };
    app.context.openStock('MSFT');
    assert.equal(selected.get('marketStudyChart'), 'MSFT');
    app.run("prepareStockOrder('AAPL','BUY')");
    assert.equal(app.element('orderSymbol').value, 'AAPL');
    assert.equal(selected.get('orderStudyChart'), 'AAPL');
    assert.equal(selected.get('marketStudyChart'), 'MSFT');
});
