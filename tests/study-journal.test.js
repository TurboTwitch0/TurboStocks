const { test } = require("node:test");
const assert = require("node:assert/strict");
const { harness } = require("./frontend-harness.cjs");

const guestKey = "turboStudyJournal:guest";

function entries(h, key = guestKey) {
    return JSON.parse(h.store.get(key) || "[]");
}

function newEntry(h, question = "Why did my practice order behave this way?") {
    h.run("startJournalEntry()");
    h.element("journalQuestion").value = question;
    h.element("journalSymbol").value = "AAPL";
    h.element("journalPlan").value = "Review the sample trade and document the evidence.";
    h.element("journalRisk").value = "One simulated order is a limited example.";
    h.element("journalReview").value = "";
}

const save = h => h.run("saveJournalEntry({preventDefault(){}})");

test("journal entries survive reload, escape note text, and move between review filters", async () => {
    const h = harness(new Map(), { boot: true });
    newEntry(h, "Study <tag> safely");
    await save(h);
    const [entry] = entries(h);
    assert.equal(entry.symbol, "AAPL");
    assert.equal(h.element("journalForm").hidden, true);
    assert.match(h.element("journalStatus").textContent, /entry saved/);
    assert.equal(h.run("account.history.length"), 0, "writing a note never places a trade");

    const reopened = harness(h.store, { boot: true });
    assert.match(reopened.element("journalList").innerHTML, /Study &lt;tag&gt; safely/);
    reopened.run(`startJournalEntry("${entry.id}")`);
    reopened.element("journalReview").value = "I checked the process before judging the result.";
    await save(reopened);
    assert.equal(entries(h)[0].createdAt, entry.createdAt);
    reopened.element("journalFilter").value = "open";
    reopened.run("renderStudyJournal()");
    assert.match(reopened.element("journalList").innerHTML, /No entries match/);
    reopened.element("journalFilter").value = "reviewed";
    reopened.run("renderStudyJournal()");
    assert.match(reopened.element("journalList").innerHTML, /checked the process/);
    reopened.run(`startJournalEntry("${entry.id}")`);
    await reopened.run("deleteJournalEntry()");
    assert.deepEqual(entries(h), []);
});

test("journal save failures keep the form open and preserve the draft", async () => {
    const h = harness(new Map(), { boot: true });
    newEntry(h, "Keep my draft");
    h.authority.commit = async () => { throw new Error("Storage is full."); };
    await save(h);
    assert.deepEqual(entries(h), []);
    assert.equal(h.element("journalForm").hidden, false);
    assert.equal(h.element("journalFields").disabled, false);
    assert.equal(h.element("journalQuestion").value, "Keep my draft");
    assert.match(h.element("journalStatus").textContent, /could not be saved.*full/i);
});

test("journal conflicts reject stale edits without overwriting another tab", async () => {
    const first = harness(new Map(), { boot: true });
    newEntry(first);
    await save(first);
    const [{ id }] = entries(first);
    const other = harness(first.store, { boot: true });
    first.run(`startJournalEntry("${id}")`);
    other.run(`startJournalEntry("${id}")`);
    other.element("journalReview").value = "Review saved by the other tab.";
    await save(other);
    first.element("journalReview").value = "Unsaved draft from the first tab.";
    await save(first);
    assert.equal(entries(first)[0].review, "Review saved by the other tab.");
    assert.equal(first.element("journalReview").value, "Unsaved draft from the first tab.");
    assert.match(first.element("journalStatus").textContent, /changed in another tab/);
});

test("journal entries are scoped to the current profile and included in validated backups", async () => {
    const h = harness(new Map(), { boot: true });
    newEntry(h, "Guest study");
    await save(h);
    newEntry(h, "Unfinished guest draft");
    h.run('setAuthMode("signup")');
    h.element("profileName").value = "Journal fixture";
    h.element("profileEmail").value = "journal@example.test";
    h.element("profilePassword").value = "fixture-password";
    h.element("profilePassword2").value = "fixture-password";
    await h.run("submitAuth()");
    assert.equal(h.element("journalForm").hidden, true);
    assert.doesNotMatch(h.element("journalList").innerHTML, /Guest study/);
    newEntry(h, "Profile study");
    await save(h);
    const profileKey = "turboStudyJournal:journal%40example.test";
    assert.equal(entries(h, profileKey)[0].question, "Profile study");
    assert.equal(entries(h)[0].question, "Guest study");

    const file = h.run("JSON.stringify(backupPayload(snapshotAppData()))");
    const restored = harness(new Map(), { boot: true });
    await restored.run("importLocalBackup")({ files: [{ size: Buffer.byteLength(file), text: async () => file }], value: "fixture.json" });
    assert.match(restored.element("backupStatus").textContent, /Backup imported/);
    assert.match(restored.element("journalList").innerHTML, /Profile study/);
    const payload = JSON.parse(file);
    const [invalid] = JSON.parse(payload.data[profileKey]);
    payload.data[profileKey] = JSON.stringify([{ ...invalid, question: " " }]);
    const invalidFile = JSON.stringify(payload);
    await restored.run("importLocalBackup")({ files: [{ size: Buffer.byteLength(invalidFile), text: async () => invalidFile }], value: "fixture-invalid.json" });
    assert.match(restored.element("backupStatus").textContent, /Import failed/);
    assert.equal(entries(restored, profileKey)[0].question, "Profile study");
});
