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

test("journal search combines company names and note text with the review filter", async () => {
    const h = harness(new Map(), { boot: true });
    newEntry(h, "Compare order previews");
    h.element("journalReview").value = "Check the timing of the confirmation.";
    await save(h);
    newEntry(h, "Record a different situation");
    h.element("journalSymbol").value = "NVDA";
    await save(h);
    const saved = h.store.get(guestKey);
    h.element("journalSearch").value = "  aPpLe    TIMING  ";
    h.run("renderStudyJournal()");
    assert.match(h.element("journalList").innerHTML, /Compare order previews/);
    assert.doesNotMatch(h.element("journalList").innerHTML, /different situation/);
    assert.equal(h.element("journalCount").textContent, "1 shown · 2 total");
    h.element("journalFilter").value = "open";
    h.run("renderStudyJournal()");
    assert.match(h.element("journalList").innerHTML, /No entries match/);
    h.run("clearJournalFilters()");
    assert.equal(h.element("journalFilter").value, "all");
    assert.equal(h.element("journalSearch").value, "");
    assert.equal(h.element("journalCount").textContent, "2 shown · 2 total");
    assert.equal(h.context.document.activeElement, h.element("journalSearch"));
    assert.equal(h.store.get(guestKey), saved);
});

test("stock shortcut prefills a new entry without overwriting an open draft", () => {
    const h = harness(new Map(), { boot: true });
    h.run('openStock("NVDA")');
    assert.match(h.element("stockDetail").innerHTML, /startStockJournalEntry\('NVDA'\)/);
    h.run('startStockJournalEntry("NVDA")');
    assert.equal(h.element("portfolio-page").classList.contains("active"), true);
    assert.equal(h.element("journalForm").hidden, false);
    assert.equal(h.element("journalSymbol").value, "NVDA");
    assert.equal(h.context.document.activeElement, h.element("journalQuestion"));
    h.element("journalQuestion").value = "Keep my draft";
    h.run('startStockJournalEntry("AAPL")');
    assert.equal(h.element("journalQuestion").value, "Keep my draft");
    assert.equal(h.element("journalSymbol").value, "NVDA");
    assert.match(h.element("journalStatus").textContent, /Save or cancel/);
    assert.equal(h.store.has(guestKey), false);
    assert.equal(h.run("account.history.length"), 0);
});

test("journal entries are scoped to the current profile and included in validated backups", async () => {
    const h = harness(new Map(), { boot: true });
    newEntry(h, "Guest study");
    await save(h);
    newEntry(h, "Unfinished guest draft");
    h.element("journalSearch").value = "guest-only query";
    h.run('setAuthMode("signup")');
    h.element("profileName").value = "Journal fixture";
    h.element("profileEmail").value = "journal@example.test";
    h.element("profilePassword").value = "fixture-password";
    h.element("profilePassword2").value = "fixture-password";
    await h.run("submitAuth()");
    assert.equal(h.element("journalForm").hidden, true);
    assert.equal(h.element("journalSearch").value, "");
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

test("journal references show their host and leave unrecognized or unsafe links as text", async () => {
    const h = harness(new Map(), {boot:true});
    newEntry(h);
    h.element("journalPlan").value = [
        "Quote source · https://quotes.example.test/company?q=AAPL&view=day",
        "Investor relations · https://investors.example.test/",
        "Event source · javascript:alert(1)",
        "Event source · https://trusted.test@attacker.test/",
        "<a href='javascript:alert(1)'>link</a>",
        "My own observation · https://my.example.test"
    ].join("\n");
    await save(h);
    const html = h.element("journalList").innerHTML;
    assert.equal((html.match(/<a /g)||[]).length,2);
    assert.match(html,/Quote source · quotes\.example\.test/);
    assert.match(html,/href="https:\/\/quotes\.example\.test\/company\?q=AAPL&amp;view=day"/);
    assert.match(html,/rel="noopener noreferrer"/);
    assert.match(html,/&lt;a href/);
    assert.doesNotMatch(html,/href="(?:javascript:|https:\/\/trusted|https:\/\/my\.)/);
    assert.equal(h.run("account.history.length"),0);
});

test("a compact briefing draft round-trips its exact links and leaves unrecognized notes in the editor",async()=>{
    const h=harness(new Map(),{boot:true});
    const text="Daily Market Update · Dec 28, 2026\nReview this claim.\nKeep this note intact.";
    const references="\nInvestor relations · https://investor.apple.com/\nSEC filings · https://www.sec.gov/edgar/browse/?CIK=320193";
    const draft={question:"What changed?",plan:text+references};
    h.run("startStockJournalEntry")("AAPL",draft);
    assert.equal(h.element("journalPlan").value,text);
    assert.equal(h.element("journalPlan").maxLength,800-references.length);
    assert.match(h.element("journalSources").innerHTML,/www.sec.gov/);
    assert.equal(h.run("journalDraft().plan"),draft.plan);
    await save(h);
    assert.equal(entries(h)[0].plan,draft.plan);
    assert.equal(h.element("journalSources").innerHTML,"");
    assert.equal(h.element("journalPlan").maxLength,800);
    const custom="Company records"+references;
    h.run("setJournalPlan")(custom);
    assert.equal(h.element("journalPlan").value,custom);
    h.run("setJournalPlan")(text+"\nEvent source · javascript:alert(0)");
    assert.equal(h.element("journalAttached").hidden,true);
    assert.match(h.element("journalPlan").value,/javascript/);
});
