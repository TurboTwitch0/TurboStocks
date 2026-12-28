"use strict";

const JOURNAL_ENTRY_LIMIT = 60;
const JOURNAL_FIELDS = { question: 100, plan: 800, risk: 500, review: 800 };
const JOURNAL_RECORD_KEYS = new Set(["id", "symbol", "createdAt", "updatedAt", ...Object.keys(JOURNAL_FIELDS)]);
const JOURNAL_RECOVERY_MESSAGE = "The saved journal contains an invalid entry. Export a browser backup before restoring a known good copy.";
let journalScope;
let journalEditing;
let journalSaving = false;
let journalReferences = "";

function validateJournalEntries(entries) {
    if (!Array.isArray(entries) || entries.length > JOURNAL_ENTRY_LIMIT) throw new Error("The study journal has an invalid entry list.");
    const ids = new Set();
    for (const entry of entries) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
            Object.keys(entry).length !== JOURNAL_RECORD_KEYS.size ||
            Object.keys(entry).some(key => !JOURNAL_RECORD_KEYS.has(key)) ||
            typeof entry.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(entry.id) || ids.has(entry.id) ||
            typeof entry.symbol !== "string" || (entry.symbol && !Object.hasOwn(stocks, entry.symbol)) ||
            ![entry.createdAt, entry.updatedAt].every(date => typeof date === "string" && date.length <= 32 && Number.isFinite(Date.parse(date))) ||
            Date.parse(entry.updatedAt) < Date.parse(entry.createdAt)) throw new Error("The study journal contains an invalid entry.");
        for (const [field, limit] of Object.entries(JOURNAL_FIELDS)) {
            if (typeof entry[field] !== "string" || entry[field].length > limit) throw new Error("A study journal field is invalid or too long.");
        }
        if (!entry.question.trim() || !entry.plan.trim()) throw new Error("Each study journal entry needs a question and a plan.");
        ids.add(entry.id);
    }
    return entries;
}

function readJournalEntries(key = workspaceKey("turboStudyJournal")) {
    const stored = getLocal(key);
    return stored === null ? [] : validateJournalEntries(JSON.parse(stored));
}

function journalStatus(message) {
    $("journalStatus").textContent = message;
}

function journalEntryMatches(entry, filter, terms) {
    const reviewed = Boolean(entry.review.trim());
    if ((filter === "reviewed" && !reviewed) || (filter === "open" && reviewed)) return false;
    if (!terms.length) return true;
    const company = entry.symbol ? stocks[entry.symbol].name : "General market study";
    const searchText = [entry.symbol, company, entry.question, entry.plan, entry.risk, entry.review].join(" ").toLowerCase();
    return terms.every(term => searchText.includes(term));
}

function journalReference(line) {
    const match = /^(Quote source|Investor relations|Event source|SEC filings) · (https:\/\/\S+)$/.exec(line);
    const url = match && window.MarketContext.link(match[2]);
    if (!url) return "";
    const host = escapeHTML(new URL(url).hostname);
    return `<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(url)}">${match[1]} · ${host} ${icon("external")}</a>`;
}
function journalText(value) {
    // Only recognized source lines become links. Preserve every other line as
    // text, including imported notes. Show the actual hostname before opening.
    return value.split("\n").map(line=>journalReference(line) || escapeHTML(line)).join("\n");
}

// Keep the v1 backup schema and all text intact. Compact only the generated
// trailing source lines. They can always be expanded back into the editable plan.
function journalRoom() {
    const field = $("journalPlan");
    $("journalRoom").textContent = journalReferences || field.value.length > 650
        ? `${Math.max(0, field.maxLength - field.value.length)} characters left in your plan.` : "";
}
function setJournalPlan(value, compact = true) {
    const lines = value.split("\n");
    const references = [];
    if (compact && value.startsWith("Daily Market Update · ")) {
        while (lines.length > 1 && journalReference(lines.at(-1))) references.unshift(lines.pop());
    }
    journalReferences = references.length ? "\n" + references.join("\n") : "";
    const field = $("journalPlan");
    field.maxLength = JOURNAL_FIELDS.plan - journalReferences.length;
    field.value = lines.join("\n");
    $("journalAttached").hidden = !references.length;
    $("journalSources").innerHTML = references.map(journalReference).join("");
    journalRoom();
}
function editJournalLinks() {
    const field = $("journalPlan");
    const start = field.value.length;
    setJournalPlan(field.value + journalReferences,false);
    field.focus();
    field.setSelectionRange(start+1,start+1);
}

function renderStudyJournal() {
    const list = $("journalList");
    if (!list) return;
    const previousOpen = new Set([...list.querySelectorAll("details[open]")].map(detail => detail.dataset.entryId));
    const previousFocus = document.activeElement;
    const focusedEntry = list.contains(previousFocus) ? previousFocus?.closest("[data-entry-id]")?.dataset.entryId : null;
    let entries;
    try {
        entries = readJournalEntries();
    } catch {
        $("journalNew").disabled = true;
        $("journalCount").textContent = "";
        list.replaceChildren();
        journalStatus(JOURNAL_RECOVERY_MESSAGE);
        return;
    }
    if ($("journalStatus").textContent === JOURNAL_RECOVERY_MESSAGE) journalStatus("");
    $("journalNew").disabled = journalSaving;
    const filter = $("journalFilter").value;
    const terms = $("journalSearch").value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const shown = entries.filter(entry => journalEntryMatches(entry, filter, terms));
    const count = `${shown.length} shown · ${entries.length} total`;
    if ($("journalCount").textContent !== count) $("journalCount").textContent = count;
    if (!shown.length) {
        list.innerHTML = `<p class="empty-state">${entries.length ? "No entries match. Try different keywords or clear the filters." : "No journal entries yet. Add a question and a plan to get started."}</p>`;
        if (focusedEntry) $("journalFilter").focus({ preventScroll: true });
        return;
    }
    list.innerHTML = shown.map(entry => {
        const date = new Date(entry.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
        const fields = [["Evidence and plan", entry.plan], ["Risk or uncertainty", entry.risk], ["Review", entry.review]];
        return `<details class="journal-entry" data-entry-id="${entry.id}"${previousOpen.has(entry.id) ? " open" : ""}>
            <summary><strong>${escapeHTML(entry.question)}</strong><span>${escapeHTML(entry.symbol || "General")} · ${escapeHTML(date)} · ${entry.review.trim() ? "Reviewed" : "To review"}</span></summary>
            <div class="journal-entry-body">
                ${fields.filter(([, value]) => value.trim()).map(([label, value]) => `<strong>${label}</strong><p>${journalText(value)}</p>`).join("")}
                <div class="row-actions">
                    <button type="button" class="secondary" onclick="startJournalEntry('${entry.id}')">Edit or review entry</button>
                    ${entry.symbol ? `<button type="button" class="text-button" data-review-company onclick="MarketDesk.open('${entry.symbol}')">Latest ${entry.symbol} update ${icon("arrow")}</button>` : ""}
                </div>
            </div>
        </details>`;
    }).join("");
    if (focusedEntry) {
        const row = list.querySelector(`[data-entry-id="${focusedEntry}"]`);
        const next = previousFocus.tagName === "SUMMARY" ? "summary" :
            previousFocus.hasAttribute?.("data-review-company") ? "[data-review-company]" : "button";
        const source = previousFocus.tagName === "A" && [...(row?.querySelectorAll("a") || [])].find(a=>a.href === previousFocus.href);
        (source || row?.querySelector(next) || $("journalFilter")).focus({ preventScroll: true });
    }
}

function clearJournalFilters() {
    $("journalSearch").value = "";
    $("journalFilter").value = "all";
    renderStudyJournal();
    $("journalSearch").focus();
}

function goToStudyJournal() {
    if (!document.querySelector("#portfolio-page.active")) showPage("portfolio");
    const title = $("journalTitle");
    title.closest(".journal-card")?.scrollIntoView({ block: "start", behavior: "instant" });
    title.focus({ preventScroll: true });
}

function startStockJournalEntry(symbol, draft) {
    if (!Object.hasOwn(stocks, symbol)) return;
    showPage("portfolio");
    goToStudyJournal();
    startJournalEntry(undefined, symbol, draft);
}

function cancelJournalEntry(restoreFocus = true) {
    const form = $("journalForm");
    if (!form || form.hidden) return;
    const returnEntry = journalEditing?.id;
    form.hidden = true;
    journalEditing = undefined;
    form.reset();
    setJournalPlan("");
    if (restoreFocus) {
        const summary = returnEntry && $("journalList").querySelector(`[data-entry-id="${returnEntry}"] summary`);
        (summary || $("journalNew")).focus({ preventScroll: true });
    }
}

function refreshStudyJournal() {
    if (!$("journalForm")) return;
    const scope = workspaceKey("turboStudyJournal");
    if (scope !== journalScope) {
        const active = document.activeElement;
        const focusWasInJournal = $("journalForm")?.contains(active) || $("journalList")?.contains(active);
        journalScope = scope;
        cancelJournalEntry(false);
        $("journalFilter").value = "all";
        $("journalSearch").value = "";
        journalStatus("");
        if (focusWasInJournal) $("journalTitle").focus({ preventScroll: true });
        $("journalList").replaceChildren();
    }
    renderStudyJournal();
}

function startJournalEntry(id, initialSymbol = "", draft = null) {
    if (journalSaving) return;
    const form = $("journalForm");
    if (!form.hidden) {
        journalStatus("Save or cancel the open entry before opening another.");
        $("journalQuestion").focus();
        return;
    }
    let entries;
    try { entries = readJournalEntries(); } catch { journalStatus(JOURNAL_RECOVERY_MESSAGE); return; }
    const entry = id ? entries.find(item => item.id === id) : null;
    if (id && !entry) { renderStudyJournal(); journalStatus("This entry is no longer available. Choose another entry."); return; }
    if (!entry && entries.length >= JOURNAL_ENTRY_LIMIT) {
        journalStatus(`This journal has ${JOURNAL_ENTRY_LIMIT} entries. Export a backup and remove an older entry before adding another.`);
        return;
    }
    journalEditing = entry;
    $("journalFormTitle").textContent = entry ? "Edit or review entry" : "New journal entry";
    $("journalDelete").hidden = !entry;
    $("journalSymbol").value = entry?.symbol ?? initialSymbol;
    for (const field of Object.keys(JOURNAL_FIELDS)) {
        const value = entry?.[field] ?? draft?.[field] ?? "";
        if (field === "plan") setJournalPlan(value);
        else $(`journal${field[0].toUpperCase() + field.slice(1)}`).value = value;
    }
    journalStatus(draft ? "Draft from the Daily Market Update. Add your observations and save when ready." : "");
    form.hidden = false;
    $("journalQuestion").focus();
}

function journalDraft() {
    const draft = { symbol: $("journalSymbol").value };
    for (const field of Object.keys(JOURNAL_FIELDS)) {
        draft[field] = $(`journal${field[0].toUpperCase() + field.slice(1)}`).value.trim();
    }
    if (draft.plan) draft.plan += journalReferences;
    return draft;
}

function saveJournalEntry(event) {
    event.preventDefault();
    const draft = journalDraft();
    if (!draft.question || !draft.plan) {
        journalStatus("Enter a study question and an evidence and plan note.");
        $(draft.question ? "journalPlan" : "journalQuestion").focus();
        return;
    }
    return commitJournalEntry(draft);
}

function deleteJournalEntry() {
    if (!journalEditing || journalSaving || !window.confirm("Delete this study journal entry?")) return;
    return commitJournalEntry(null);
}

function commitJournalEntry(draft) {
    if (journalSaving || journalEditing === undefined) return;
    const editing = journalEditing;
    const key = workspaceKey("turboStudyJournal");
    const form = $("journalForm");
    const fields = $("journalFields");
    journalSaving = true;
    fields.disabled = true;
    $("journalNew").disabled = true;
    journalStatus(draft ? "Saving entry…" : "Deleting entry…");
    return withAppDataLock(() => {
        let entries;
        try { entries = readJournalEntries(key); } catch { throw new Error(JOURNAL_RECOVERY_MESSAGE); }
        if (editing) {
            const current = entries.find(entry => entry.id === editing.id);
            if (JSON.stringify(current) !== JSON.stringify(editing)) {
                throw new Error("This entry changed in another tab. Copy any draft text you want to keep, then cancel and reopen the saved entry.");
            }
            const updatedAt = new Date(Math.max(Date.now(), Date.parse(editing.updatedAt))).toISOString();
            entries = draft
                ? entries.map(entry => entry.id === editing.id ? { ...entry, ...draft, updatedAt } : entry)
                : entries.filter(entry => entry.id !== editing.id);
        } else {
            if (entries.length >= JOURNAL_ENTRY_LIMIT) throw new Error("The journal is full. Export a backup and remove an older entry before saving.");
            const now = new Date().toISOString();
            entries = [{ id: crypto.randomUUID(), ...draft, createdAt: now, updatedAt: now }, ...entries];
        }
        setLocal(key, JSON.stringify(validateJournalEntries(entries)));
        afterDataCommit(() => {
            if (workspaceKey("turboStudyJournal") !== key) return;
            const active = document.activeElement;
            const restoreFocus = form.contains(active) || active === document.body || !active;
            journalSaving = false;
            renderStudyJournal();
            cancelJournalEntry(restoreFocus);
            journalStatus(draft ? "Study journal entry saved." : "Study journal entry deleted.");
        });
    }, {
        scope: "workspace",
        onError: error => {
            if (workspaceKey("turboStudyJournal") === key) journalStatus(`Change could not be saved. ${error.message}`);
        },
        onSettled: () => {
            journalSaving = false;
            fields.disabled = false;
            renderStudyJournal();
        }
    });
}

window.refreshStudyJournal = refreshStudyJournal;
onDocumentReady(() => {
    const form = $("journalForm");
    if (!form) return;
    for (const stock of Object.values(stocks)) {
        const option = document.createElement("option");
        option.value = stock.symbol;
        option.textContent = `${stock.symbol} — ${stock.name}`;
        $("journalSymbol").appendChild(option);
    }
    $("journalPlan").addEventListener("input",journalRoom);
    $("journalExpandLinks").addEventListener("click",editJournalLinks);
    form.addEventListener("submit", saveJournalEntry);
    refreshStudyJournal();
});
