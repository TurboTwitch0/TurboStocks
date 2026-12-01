const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./frontend-harness.cjs");

const notesKey = "turboCommunityNotes:guest";
const accountKey = "turboGuestStateV2";
const journalKey = "turboStudyJournal:guest";

async function exportWorkspace(symbol) {
    const source = harness(new Map(), { boot: true });
    source.element("communityClaimSymbol").value = symbol;
    source.element("communityClaim").value = "Check the date and source of this sample claim.";
    source.element("communitySource").value = "Other";
    source.element("communityTone").value = "unverified";
    await source.run("saveCommunityNote({preventDefault(){}})");
    await source.run('placePaperOrder("AAPL","BUY",0.25)');
    source.run("startJournalEntry()");
    source.element("journalQuestion").value = "Did the preview match my trade history?";
    source.element("journalSymbol").value = "AAPL";
    source.element("journalPlan").value = "Compare the displayed preview and saved activity.";
    source.element("journalRisk").value = "I only tested one order.";
    source.element("journalReview").value = "The displayed quantities matched.";
    await source.run("saveJournalEntry({preventDefault(){}})");
    source.run("downloadJSON=payload=>{window.exportedBackup=payload};");
    await source.run("exportLocalBackup()");
    return JSON.parse(JSON.stringify(source.context.exportedBackup));
}

async function importWorkspace(target, payload) {
    const json = JSON.stringify(payload);
    const input = target.element("backupImportFile");
    input.files = [{ size: Buffer.byteLength(json), text: async () => json }];
    await target.run("importLocalBackup(document.getElementById('backupImportFile'))");
    return target.element("backupStatus").textContent;
}

test("a backup with an IBM community note restores the note, paper trade, and journal intact", async () => {
    const payload = await exportWorkspace("ibm");
    assert.equal(JSON.parse(payload.data[notesKey])[0].symbol, "IBM");
    assert.equal(JSON.parse(payload.data[accountKey]).account.history[0].shares, 0.25);
    assert.equal(JSON.parse(payload.data[journalKey])[0].review, "The displayed quantities matched.");

    const restored = harness(new Map([["otherAppKey", "keep"]]), { boot: true });
    assert.match(await importWorkspace(restored, payload), /Backup imported/);
    for (const key of [notesKey, accountKey, journalKey]) assert.equal(restored.store.get(key), payload.data[key], key);
    assert.equal(restored.store.get("otherAppKey"), "keep");
});

test("malformed community tickers and unsupported paper holdings still reject the whole backup", async () => {
    const saved = await exportWorkspace("AAPL");
    const badNote = structuredClone(saved);
    const note = JSON.parse(badNote.data[notesKey])[0];
    badNote.data[notesKey] = JSON.stringify([{ ...note, symbol: "IBM inc!" }]);

    const badHolding = structuredClone(saved);
    const workspace = JSON.parse(badHolding.data[accountKey]);
    workspace.account.positions.IBM = { shares: 1, averagePrice: 50 };
    badHolding.data[accountKey] = JSON.stringify(workspace);

    for (const [payload, error] of [[badNote, /invalid note/], [badHolding, /unsupported sample symbol IBM/]]) {
        const target = harness(new Map([["novaTheme", "dark"]]), { boot: true });
        const before = [...target.store];
        assert.match(await importWorkspace(target, payload), error);
        assert.deepEqual([...target.store], before);
    }
});

test("an existing version 1 backup with a sample ticker note remains compatible", async () => {
    const note = { id: "legacy-note", symbol: "AAPL", source: "Other", tone: "mixed",
        claim: "Check the original source.", createdAt: "2026-10-20T18:30:00.000Z" };
    const notes = JSON.stringify([note]);
    const target = harness(new Map(), { boot: true });
    const payload = { product: "Turbo Stocks", formatVersion: 1, data: { turboCommunityNotes: notes, novaTheme: "dark" } };
    assert.match(await importWorkspace(target, payload), /Backup imported/);
    assert.equal(target.store.get("turboCommunityNotes"), notes);
    assert.equal(target.run("communityNotes[0].symbol"), "AAPL");
});
