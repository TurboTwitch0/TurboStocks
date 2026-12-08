import { Virtualizer, observeElementRect, observeElementOffset, elementScroll } from "./vendor/virtual-core.js";

export function mountTradeHistory(box, trades, renderRowContent) {
    const viewport = document.createElement("div");
    viewport.className = "trade-history-viewport";
    viewport.tabIndex = 0;
    viewport.setAttribute("role", "region");
    viewport.setAttribute("aria-label", "Scrollable trade history");
    viewport.setAttribute("aria-describedby", "historyViewStatus");

    const list = document.createElement("div");
    list.className = "trade-history-list";
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", "Matching trades");
    viewport.append(list);
    box.replaceChildren(viewport);

    function createRow(index) {
        const row = document.createElement("div");
        row.className = "history-row";
        row.dataset.index = index;
        row.setAttribute("role", "listitem");
        row.setAttribute("aria-posinset", index + 1);
        row.setAttribute("aria-setsize", trades.length);
        row.innerHTML = renderRowContent(trades[index]);
        return row;
    }

    const sample = createRow(0);
    list.append(sample);
    const estimatedSize = sample.offsetHeight || 96;
    sample.remove();

    const mounted = new Map();
    let nextFrame = 0;
    const virtualizer = new Virtualizer({
        count: trades.length,
        getScrollElement: () => viewport,
        estimateSize: () => estimatedSize,
        observeElementRect,
        observeElementOffset,
        scrollToFn: elementScroll,
        overscan: 6,
        onChange: () => {
            if (!nextFrame) nextFrame = requestAnimationFrame(render);
        }
    });

    function render() {
        nextFrame = 0;
        const items = virtualizer.getVirtualItems();
        const visible = new Set(items.map(item => item.index));
        let removed = false;
        for (const [index, row] of mounted) {
            if (visible.has(index)) continue;
            row.remove();
            mounted.delete(index);
            removed = true;
        }
        if (removed) virtualizer.measureElement(null);

        let previous = null;
        const added = [];
        for (const { index, start } of items) {
            let row = mounted.get(index);
            if (!row) {
                row = createRow(index);
                mounted.set(index, row);
                added.push(row);
            }
            const next = previous ? previous.nextElementSibling : list.firstElementChild;
            if (row !== next) list.insertBefore(row, next);
            row.style.transform = `translateY(${start}px)`;
            previous = row;
        }
        for (const row of added) virtualizer.measureElement(row);
        list.style.height = `${virtualizer.getTotalSize()}px`;
    }

    // Without a framework adapter, wire the core's observer lifecycle here.
    const unmount = virtualizer._didMount();
    const jumpToEdge = event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            (event.key !== "Home" && event.key !== "End")) return;
        event.preventDefault();
        const start = event.key === "Home";
        virtualizer.scrollToIndex(start ? 0 : trades.length - 1, { align: start ? "start" : "end" });
    };
    viewport.addEventListener("keydown", jumpToEdge);
    const dispose = () => {
        viewport.removeEventListener("keydown", jumpToEdge);
        cancelAnimationFrame(nextFrame);
        unmount();
    };
    try {
        virtualizer._willUpdate();
        render();
    } catch (error) {
        dispose();
        throw error;
    }
    return dispose;
}
