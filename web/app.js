(() => {
  const state = {
    cases: [],
    caseId: "case-01",
    caseData: null,
    activeSuspect: null,
    mode: "desk", // "desk" | "rookie"
    mobilePage: "suspects", // "suspects" | "ledger"
    maxQuestions: 20,
    loading: false,
    error: "",
    selectedCulprit: null,
    selectedExhibits: new Set(),
    rookie: null,
    rookieBusy: false,
    rookieError: "",
    notes: {}, // `${caseId}|${suspect}|${lineId}` -> {status, note, label}
    expanded: new Set(),
    revealOpen: false,
    holdHint: "",
  };

  const el = {
    caseSwitcher: document.getElementById("caseSwitcher"),
    tabDesk: document.getElementById("tabDesk"),
    tabRookie: document.getElementById("tabRookie"),
    questionsLeft: document.getElementById("questionsLeft"),
    mobilePageBar: document.getElementById("mobilePageBar"),
    mobTabSuspects: document.getElementById("mobTabSuspects"),
    mobTabLedger: document.getElementById("mobTabLedger"),
    mobPinBadge: document.getElementById("mobPinBadge"),
    viewDesk: document.getElementById("viewDesk"),
    viewRookie: document.getElementById("viewRookie"),
    pageSuspects: document.getElementById("pageSuspects"),
    pageLedger: document.getElementById("pageLedger"),
    caseTitle: document.getElementById("caseTitle"),
    caseWindow: document.getElementById("caseWindow"),
    caseSymptom: document.getElementById("caseSymptom"),
    lineupList: document.getElementById("lineupList"),
    activeSuspectName: document.getElementById("activeSuspectName"),
    activeSuspectLines: document.getElementById("activeSuspectLines"),
    askForm: document.getElementById("askForm"),
    questionInput: document.getElementById("questionInput"),
    askSubmit: document.getElementById("askSubmit"),
    starterRow: document.getElementById("starterRow"),
    tapeArea: document.getElementById("tapeArea"),
    ledgerMeta: document.getElementById("ledgerMeta"),
    boardList: document.getElementById("boardList"),
    warrantDock: document.getElementById("warrantDock"),
    rookieBudget: document.getElementById("rookieBudget"),
    rookieBody: document.getElementById("rookieBody"),
    rookieError: document.getElementById("rookieError"),
    btnRookieWatch: document.getElementById("btnRookieWatch"),
    btnRookieStep: document.getElementById("btnRookieStep"),
    btnRookieRun: document.getElementById("btnRookieRun"),
    btnRookieReset: document.getElementById("btnRookieReset"),
    revealBackdrop: document.getElementById("revealBackdrop"),
    revealSheet: document.getElementById("revealSheet"),
  };

  // Minimal original 16x16 geometric marks (uniform 1.5px stroke)
  function suspectGlyph(name) {
    const n = String(name || "").toLowerCase();
    const wrap = (inner) =>
      `<svg class="suspect-glyph" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
    if (n.includes("front")) return wrap('<rect x="2" y="3" width="12" height="10" rx="2"/><line x1="2" y1="6.5" x2="14" y2="6.5"/>');
    if (n.includes("cart")) return wrap('<path d="M2.5 3.5h2l1.3 6.5h6.7l1.2-4.5H5.2"/><circle cx="7" cy="13" r="1"/><circle cx="11.5" cy="13" r="1"/>');
    if (n.includes("pay")) return wrap('<rect x="2" y="4" width="12" height="8" rx="1.8"/><line x1="2" y1="7" x2="14" y2="7"/>');
    if (n.includes("check") || n.includes("order")) return wrap('<rect x="3.5" y="2.5" width="9" height="11" rx="1.5"/><path d="M6 6.5h4M6 9.5h2.5"/>');
    if (n.includes("ship")) return wrap('<path d="M2 5.5l6-3 6 3-6 3-6-3z"/><path d="M2 5.5v5l6 3 6-3v-5"/>');
    if (n.includes("curren")) return wrap('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v6M6.5 6.8h3M6.5 9.2h3"/>');
    if (n.includes("email") || n.includes("mail")) return wrap('<rect x="2" y="3.5" width="12" height="9" rx="1.8"/><path d="M2.5 4.5l5.5 4 5.5-4"/>');
    if (n.includes("ad") || n.includes("rec")) return wrap('<polygon points="8,2.2 9.8,6 14,6.4 10.8,9.2 11.7,13.4 8,11.2 4.3,13.4 5.2,9.2 2,6.4 6.2,6"/>');
    if (n.includes("prod") || n.includes("cat")) return wrap('<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>');
    if (n.includes("queue")) return wrap('<line x1="3" y1="4.5" x2="13" y2="4.5"/><line x1="3" y1="8" x2="13" y2="8"/><line x1="3" y1="11.5" x2="10" y2="11.5"/>');
    if (n.includes("user")) return wrap('<circle cx="8" cy="5.5" r="2.5"/><path d="M3.5 13c.8-2.4 2.4-3.5 4.5-3.5s3.7 1.1 4.5 3.5"/>');
    if (n.includes("db") || n.includes("redis")) return wrap('<ellipse cx="8" cy="4.2" rx="5" ry="2"/><path d="M3 4.2v7.6c0 1.1 2.2 2 5 2s5-.9 5-2V4.2"/>');
    return wrap('<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.5"/>');
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || "Request failed.");
    }
    return data;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  // Highlight key error tokens without altering verbatim log text.
  const KW_RE = /(\b(?:[A-Za-z]+Exception|ERROR|FATAL|PANIC|CRITICAL|timeout|timed out|refused|rpc error|status=5\d\d|HTTP 5\d\d|failed)\b)/gi;

  function highlightLogText(text) {
    const escaped = escapeHtml(text);
    return escaped.replace(KW_RE, '<span class="log-kw">$1</span>');
  }

  function pinnedSet() {
    const set = new Set();
    for (const p of state.caseData?.pins || []) set.add(p.line_id);
    return set;
  }

  function pinCountBySuspect(svc) {
    return (state.caseData?.pins || []).filter((p) => p.container_name === svc).length;
  }

  function setMode(next) {
    state.mode = next;
    el.viewDesk.classList.toggle("active", next === "desk");
    el.viewRookie.classList.toggle("active", next === "rookie");
    el.tabDesk.classList.toggle("active", next === "desk");
    el.tabDesk.setAttribute("aria-selected", String(next === "desk"));
    el.tabRookie.classList.toggle("active", next === "rookie");
    el.tabRookie.setAttribute("aria-selected", String(next === "rookie"));
    el.mobilePageBar.hidden = next !== "desk";
    if (next === "rookie") renderRookie();
  }

  function setMobilePage(page) {
    state.mobilePage = page;
    el.pageSuspects.classList.toggle("active-mobile", page === "suspects");
    el.pageLedger.classList.toggle("active-mobile", page === "ledger");
    el.mobTabSuspects.classList.toggle("active", page === "suspects");
    el.mobTabSuspects.setAttribute("aria-selected", String(page === "suspects"));
    el.mobTabLedger.classList.toggle("active", page === "ledger");
    el.mobTabLedger.setAttribute("aria-selected", String(page === "ledger"));
  }

  function openReveal() {
    if (!state.caseData?.warrant) return;
    state.revealOpen = true;
    renderRevealSheet();
    el.revealBackdrop.hidden = false;
  }

  function closeReveal() {
    state.revealOpen = false;
    el.revealBackdrop.hidden = true;
  }

  function renderCaseSwitcher() {
    el.caseSwitcher.innerHTML = state.cases
      .map(
        (c) =>
          `<button type="button" class="case-btn ${c.case_id === state.caseId ? "active" : ""}" data-case="${escapeHtml(c.case_id)}">${escapeHtml(c.label)}</button>`
      )
      .join("");
  }

  function renderQuestionsLeft() {
    const asked = state.caseData?.questions_asked || 0;
    const left = Math.max(0, state.maxQuestions - asked);
    el.questionsLeft.textContent = `${left} left`;
    el.questionsLeft.classList.toggle("low", left <= 4);
  }

  function renderPinCounts() {
    const n = (state.caseData?.pins || []).length;
    el.mobPinBadge.textContent = String(n);
    el.ledgerMeta.textContent = `${n} pinned`;
  }

  function renderLineup() {
    const suspects = state.caseData?.suspects || [];
    const history = state.caseData?.history || {};
    el.lineupList.innerHTML = suspects
      .map((s) => {
        const active = s.name === state.activeSuspect;
        const pins = pinCountBySuspect(s.name);
        const asked = (history[s.name] || []).length > 0;
        return `
          <button
            type="button"
            class="suspect-card ${active ? "active" : ""}"
            role="option"
            aria-selected="${active}"
            data-suspect="${escapeHtml(s.name)}" title="${escapeHtml(s.name)}"
          >
            ${suspectGlyph(s.name)}
            <span class="suspect-card-meta">
              <span class="suspect-card-name">${escapeHtml(s.name)}</span>
              <span class="suspect-card-activity">
                <span class="activity-dot ${asked ? "asked" : ""}" aria-hidden="true"></span>
                <span>${Number(s.line_count || 0).toLocaleString()}</span>
              </span>
            </span>
            ${pins ? `<span class="suspect-pin-pill">${pins}</span>` : ""}
          </button>
        `;
      })
      .join("");
  }

  function renderRoomHeader() {
    const c = state.caseData;
    if (!c) return;
    el.caseTitle.textContent = c.title;
    el.caseWindow.textContent = `${c.window_start}–${c.window_end} UTC`;
    el.caseSymptom.textContent = c.symptom;
    el.activeSuspectName.textContent = state.activeSuspect || "—";
    const svcObj = (c.suspects || []).find((s) => s.name === state.activeSuspect);
    el.activeSuspectLines.textContent = svcObj
      ? `${Number(svcObj.line_count || 0).toLocaleString()} log lines`
      : "";
    el.questionInput.placeholder = state.activeSuspect ? `Ask ${state.activeSuspect}…` : "Ask this suspect…";
    el.starterRow.innerHTML = (c.starters || [])
      .map(
        (q) =>
          `<button type="button" class="starter-pill" data-starter="${escapeHtml(q)}" ${state.loading ? "disabled" : ""}>${escapeHtml(q)}</button>`
      )
      .join("");
  }

  // Long log lines / stack traces fold to their first meaningful line.
  function logMessage(message, key) {
    const text = String(message ?? "");
    const parts = text.split(" | ").map((x) => x.trim()).filter(Boolean);
    let head = parts[0] || text;
    if (/^(info|warn|error|debug|trace):/i.test(head) && parts.length > 1) head = parts[1];
    const long = parts.length > 1 || text.length > 140;
    if (!long) {
      return `<div class="log-msg">${highlightLogText(text)}</div>`;
    }
    const open = state.expanded.has(key);
    const shown = open ? text : head;
    return `<div class="log-msg"><span class="log-text ${open ? "open" : "folded"}">${highlightLogText(shown)}</span><button type="button" class="fold-btn" data-fold="${escapeHtml(key)}" aria-expanded="${open}">${open ? "Fold" : "Show full line"}</button></div>`;
  }

  function noteKey(suspect, lineId) {
    return `${state.caseId}|${suspect}|${lineId}`;
  }

  function explainBlock(suspect, lineId) {
    const n = state.notes[noteKey(suspect, lineId)];
    const attrs = `data-explain="${escapeHtml(lineId)}" data-explain-suspect="${escapeHtml(suspect)}"`;
    if (!n) {
      return `<div class="explain-slot"><button type="button" class="explain-btn" ${attrs}>Explain</button></div>`;
    }
    if (n.status === "loading") {
      return `<div class="explain-slot"><button type="button" class="explain-btn" ${attrs} disabled>Reading…</button></div>`;
    }
    if (n.status === "shown") {
      return `<div class="explain-slot"><p class="explain-note">${escapeHtml(n.note)} <span class="explain-label">${escapeHtml(n.label)}</span></p></div>`;
    }
    return `<div class="explain-slot"><span class="explain-none">No plain note for this line.</span></div>`;
  }

  function rerenderNotes() {
    renderTape();
    renderBoard();
    if (state.mode === "rookie") renderRookie();
  }

  async function explainLine(suspect, lineId) {
    const key = noteKey(suspect, lineId);
    if (state.notes[key]) return;
    const caseId = state.caseId;
    state.notes[key] = { status: "loading" };
    rerenderNotes();
    try {
      const data = await api(`/api/cases/${encodeURIComponent(caseId)}/explain`, {
        method: "POST",
        body: JSON.stringify({ suspect, line_id: lineId }),
      });
      if (data.shown === true && typeof data.note === "string" && data.note) {
        state.notes[key] = { status: "shown", note: data.note, label: data.label || "AI explanation, may be wrong" };
      } else {
        state.notes[key] = { status: "hidden" };
      }
    } catch {
      state.notes[key] = { status: "hidden" };
    }
    rerenderNotes();
  }

  function renderTape() {
    const svc = state.activeSuspect;
    const turns = (state.caseData?.history?.[svc] || []).slice().reverse();
    const pinned = pinnedSet();
    const parts = [];

    if (state.loading) {
      parts.push(`
        <div class="tape-loading">
          <span class="pulse-dot"></span>
          <span>Checking ${escapeHtml(svc)} logs…</span>
        </div>
      `);
    }

    if (state.error) {
      parts.push(`<div class="tape-error">${escapeHtml(state.error)}</div>`);
    }

    if (!turns.length && !state.loading) {
      parts.push(`
        <div class="tape-empty">
          Tap a quick question above or ask ${escapeHtml(svc)} anything. It only answers from its own real logs.
        </div>
      `);
    }

    for (const t of turns) {
      const jump =
        t.points_to && (state.caseData?.suspects || []).some((s) => s.name === t.points_to)
          ? `<button type="button" class="jump-link" data-jump="${escapeHtml(t.points_to)}">Ask ${escapeHtml(t.points_to)} →</button>`
          : "";

      const rows = (t.lines || [])
        .map((ln) => {
          const isPinned = pinned.has(ln.line_id);
          return `
            <div class="log-slip ${isPinned ? "pinned" : ""}">
              <div class="log-slip-top">
                <div class="log-meta">
                  <span class="log-time">${escapeHtml(ln.time)}</span>
                  <span class="log-id">${escapeHtml(ln.line_id)}</span>
                </div>
                <button type="button" class="pin-btn ${isPinned ? "pinned" : ""}" data-pin="${escapeHtml(ln.line_id)}">
                  ${isPinned ? "Pinned" : "Pin"}
                </button>
              </div>
              ${logMessage(ln.message, `${state.caseId}|tape|${ln.line_id}`)}
              <div class="log-slip-foot">
                ${explainBlock(ln.container_name || svc, ln.line_id)}
              </div>
            </div>
          `;
        })
        .join("");

      parts.push(`
        <article class="turn-slip">
          <div class="turn-q">You · ${escapeHtml(t.question)}</div>
          <div class="turn-voice-row">
            <p class="turn-voice">“${escapeHtml(t.reply_text)}”</p>
            ${jump}
          </div>
          ${rows ? `<div class="log-list">${rows}</div>` : ""}
        </article>
      `);
    }

    el.tapeArea.innerHTML = parts.join("");
  }

  function renderBoard() {
    const c = state.caseData;
    const pins = c?.pins || [];
    renderPinCounts();

    if (!pins.length) {
      el.boardList.innerHTML = `
        <div class="ledger-empty">
          No lines pinned yet. Pin a log line from any suspect on the left to build your case ledger.
        </div>
      `;
      el.warrantDock.innerHTML = `
        <div class="warrant-dock-empty">Pin at least one log line to unlock the warrant seal.</div>
      `;
      return;
    }

    const mismatches = c?.mismatches || [];
    const mismatchHtml = mismatches.length
      ? `
        <div class="mismatch-slip" role="status">
          <div class="mismatch-head">Stories don't match</div>
          ${mismatches
            .map(
              (m) => `
                <div class="mismatch-item">
                  <span class="mismatch-meta">${escapeHtml(m.time)} · ${escapeHtml(m.line_id)}</span>
                  <span>${escapeHtml(m.message)}</span>
                </div>
              `
            )
            .join("")}
        </div>
      `
      : "";

    el.boardList.innerHTML =
      mismatchHtml +
      pins
        .map(
          (ln) => `
            <div class="log-slip pinned">
              <div class="log-slip-top">
                <div class="log-meta">
                  <span class="log-time">${escapeHtml(ln.time)}</span>
                  <span class="log-svc-tag">${escapeHtml(ln.container_name)}</span>
                  <span class="log-id">${escapeHtml(ln.line_id)}</span>
                </div>
                <button type="button" class="pin-btn" data-unpin="${escapeHtml(ln.line_id)}">Remove</button>
              </div>
              ${logMessage(ln.message, `${state.caseId}|board|${ln.line_id}`)}
              <div class="log-slip-foot">
                ${explainBlock(ln.container_name, ln.line_id)}
              </div>
            </div>
          `
        )
        .join("");

    renderWarrantDock();
  }

  function renderWarrantDock() {
    const c = state.caseData;
    if (!c) return;

    if (c.warrant) {
      el.warrantDock.innerHTML = `
        <div class="dock-row">
          <span class="dock-label">Warrant signed: <strong>${escapeHtml(c.warrant.accused)}</strong></span>
          <button type="button" class="btn-ink" id="btnViewVerdict">View Verdict</button>
        </div>
      `;
      return;
    }

    const pins = c.pins || [];
    const eligible = [...new Set(pins.map((p) => p.container_name))];
    if (!eligible.includes(state.selectedCulprit)) {
      state.selectedCulprit = eligible[0] || null;
    }
    // Keep selectedExhibits synced to valid pins
    const pinIds = new Set(pins.map((p) => p.line_id));
    for (const id of [...state.selectedExhibits]) {
      if (!pinIds.has(id)) state.selectedExhibits.delete(id);
    }
    if (state.selectedExhibits.size === 0 && state.selectedCulprit) {
      const suspectPins = pins.filter((p) => p.container_name === state.selectedCulprit);
      for (const p of suspectPins.slice(0, 2)) state.selectedExhibits.add(p.line_id);
    }

    el.warrantDock.innerHTML = `
      <div class="dock-row">
        <span class="dock-label">Accuse</span>
        <div class="culprit-pills">
          ${eligible
            .map(
              (svc) =>
                `<button type="button" class="culprit-pill ${svc === state.selectedCulprit ? "selected" : ""}" data-culprit="${escapeHtml(svc)}">${escapeHtml(svc)}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="exhibit-chips">
        ${pins
          .map((ln) => {
            const checked = state.selectedExhibits.has(ln.line_id) ? "checked" : "";
            return `
              <label class="exhibit-chip">
                <input type="checkbox" data-exhibit="${escapeHtml(ln.line_id)}" ${checked} />
                <span>${escapeHtml(ln.container_name)} · ${escapeHtml(ln.line_id)}</span>
              </label>
            `;
          })
          .join("")}
      </div>

      <button
        type="button"
        class="stamp-hold-btn"
        id="btnStampWarrant"
        ${!state.selectedCulprit ? "disabled" : ""}
        aria-description="Press and hold for 400 milliseconds to stamp and sign the warrant"
      >
        <span class="stamp-hold-fill" aria-hidden="true"></span>
        <span class="stamp-hold-label">Hold to Sign Warrant</span>
        <span class="stamp-hold-hint" id="stampHoldHint">${escapeHtml(state.holdHint || "0.4s")}</span>
      </button>
    `;
  }

  function renderRevealSheet() {
    const c = state.caseData;
    const w = c?.warrant;
    if (!c || !w) return;

    const nextIds = state.cases.map((x) => x.case_id);
    const nextIdx = (nextIds.indexOf(state.caseId) + 1) % nextIds.length;
    const nextCaseId = nextIds[nextIdx];
    const nextLabel = state.cases[nextIdx]?.label || "Next Case";

    el.revealSheet.innerHTML = `
      <div class="reveal-top">
        <div>
          <h2 class="reveal-title" id="revealTitle">${w.correct ? "Right suspect." : "Wrong suspect."}</h2>
        </div>
        <div class="stamp-seal ${w.correct ? "ok" : ""}">${w.correct ? "CAUGHT" : "MISSED"}</div>
      </div>

      <div class="verdict-grid">
        <div class="verdict-cell">
          <div class="verdict-k">Your warrant</div>
          <div class="verdict-v">${escapeHtml(w.accused)}</div>
          <div class="verdict-sub">${w.questions_asked} question${w.questions_asked === 1 ? "" : "s"} · ${escapeHtml((w.cited_pin_ids || []).join(", ") || "no exhibits")}</div>
        </div>
        <div class="verdict-cell">
          <div class="verdict-k">Real culprit</div>
          <div class="verdict-v">${escapeHtml(w.culprit)}</div>
          <div class="verdict-sub">Fault started at ${escapeHtml(w.inject_time)} UTC</div>
        </div>
      </div>

      ${w.reveal_story ? `<p class="reveal-story">${escapeHtml(w.reveal_story)}</p>` : ""}

      ${
        w.root_cause_excerpt && w.root_cause_excerpt !== "None"
          ? `<div class="root-box">${escapeHtml(w.root_cause_excerpt)}</div>`
          : ""
      }

      <div class="verdict-cell">
        <div class="verdict-k">Naive loudest-error baseline</div>
        <div class="verdict-v">${escapeHtml(w.naive_baseline.service)} (${Number(w.naive_baseline.error_lines || 0).toLocaleString()} error lines)</div>
        <div class="verdict-sub">
          ${
            w.naive_baseline.correct
              ? "The loudest service happened to be guilty in this case."
              : "Fooled by noise. The loudest service was innocent — reading real logs won."
          }
        </div>
      </div>

      ${
        w.share_card
          ? `<div class="share-card">
              <div class="share-text" id="shareCardText">${escapeHtml(w.share_card)}</div>
              <button type="button" class="btn-glass" id="btnCopyShare">Copy result</button>
            </div>`
          : ""
      }

      <div class="reveal-actions">
        <button type="button" class="btn-glass" id="btnCloseReveal">Close</button>
        <div class="reveal-actions-right">
          <button type="button" class="btn-glass" id="btnReplayCase">Replay ${escapeHtml(c.label)}</button>
          <button type="button" class="btn-ink" id="btnNextCase" data-next="${escapeHtml(nextCaseId)}">Open ${escapeHtml(nextLabel)} →</button>
        </div>
      </div>
    `;
  }

  function renderAll() {
    renderCaseSwitcher();
    renderQuestionsLeft();
    renderLineup();
    renderRoomHeader();
    renderTape();
    renderBoard();
    if (state.mode === "rookie") renderRookie();
    if (state.revealOpen && state.caseData?.warrant) renderRevealSheet();
  }

  async function loadCase(caseId) {
    state.caseId = caseId;
    state.error = "";
    state.loading = false;
    state.selectedCulprit = null;
    state.selectedExhibits.clear();
    state.rookie = null;
    state.rookieError = "";
    state.holdHint = "";
    closeReveal();
    const data = await api(`/api/cases/${encodeURIComponent(caseId)}`);
    state.caseData = data;
    state.activeSuspect = data.suspects[0]?.name || null;
    setMode("desk");
    setMobilePage("suspects");
    renderAll();
  }

  async function sendQuestion(question) {
    const q = question.trim();
    if (!q || !state.activeSuspect || state.loading) return;
    state.loading = true;
    state.error = "";
    el.askSubmit.disabled = true;
    renderRoomHeader();
    renderTape();

    try {
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/ask`, {
        method: "POST",
        body: JSON.stringify({ suspect: state.activeSuspect, question: q }),
      });
      state.caseData.history[state.activeSuspect] =
        state.caseData.history[state.activeSuspect] || [];
      state.caseData.history[state.activeSuspect].push(data.turn);
      state.caseData.questions_asked = data.questions_asked;
      if (typeof data.max_questions_per_case === "number") {
        state.maxQuestions = data.max_questions_per_case;
      }
      state.caseData.pins = data.pins;
      if (data.mismatches) state.caseData.mismatches = data.mismatches;
      el.questionInput.value = "";
    } catch (err) {
      state.error = err.message || "Could not reach suspect.";
    } finally {
      state.loading = false;
      el.askSubmit.disabled = false;
      renderAll();
    }
  }

  async function togglePin(lineId) {
    try {
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/pin`, {
        method: "POST",
        body: JSON.stringify({ line_id: lineId }),
      });
      state.caseData.pins = data.pins;
      state.caseData.mismatches = data.mismatches || [];
      renderAll();
    } catch (err) {
      state.error = err.message || "Could not update pin.";
      renderTape();
    }
  }

  let warrantSubmitting = false;

  async function submitWarrant() {
    if (!state.selectedCulprit || warrantSubmitting) return;
    warrantSubmitting = true;
    const btn = document.getElementById("btnStampWarrant");
    if (btn) {
      btn.classList.remove("holding");
      btn.classList.add("stamped");
      btn.disabled = true;
    }
    try {
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/warrant`, {
        method: "POST",
        body: JSON.stringify({
          suspect: state.selectedCulprit,
          pin_ids: [...state.selectedExhibits],
        }),
      });
      state.caseData.warrant = data.warrant;
      state.holdHint = "";
      renderWarrantDock();
      openReveal();
    } catch (err) {
      state.error = err.message || "Could not sign warrant.";
      if (btn) {
        btn.classList.remove("stamped");
        btn.disabled = false;
      }
      renderTape();
    } finally {
      warrantSubmitting = false;
    }
  }

  async function replayCase() {
    await api(`/api/cases/${encodeURIComponent(state.caseId)}/reset`, { method: "POST" });
    await loadCase(state.caseId);
  }

  // ===========================
  // HOLD-TO-STAMP (400ms) LOGIC
  // ===========================
  const HOLD_MS = 400;
  let holdTimer = null;
  let holdActiveBtn = null;
  let holdCompleted = false;

  function startHold(btn) {
    if (!btn || btn.disabled || holdTimer) return;
    holdActiveBtn = btn;
    holdCompleted = false;
    btn.classList.add("holding");
    const hint = document.getElementById("stampHoldHint");
    if (hint) hint.textContent = "Stamping…";
    holdTimer = setTimeout(() => {
      holdTimer = null;
      holdCompleted = true;
      if (navigator.vibrate) {
        try { navigator.vibrate(18); } catch {}
      }
      submitWarrant();
    }, HOLD_MS);
  }

  function cancelHold(showShortHint) {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (holdActiveBtn) {
      holdActiveBtn.classList.remove("holding");
      holdActiveBtn = null;
    }
    if (showShortHint && !holdCompleted) {
      state.holdHint = "Hold 0.4s";
      const hint = document.getElementById("stampHoldHint");
      if (hint) hint.textContent = "Hold 0.4s";
    }
  }

  el.warrantDock.addEventListener("pointerdown", (e) => {
    const btn = e.target.closest("#btnStampWarrant");
    if (!btn || btn.disabled || e.button > 0) return;
    e.preventDefault();
    startHold(btn);
  });

  el.warrantDock.addEventListener("pointerup", (e) => {
    if (holdActiveBtn) cancelHold(true);
  });

  el.warrantDock.addEventListener("pointerleave", () => {
    if (holdActiveBtn) cancelHold(false);
  });

  el.warrantDock.addEventListener("pointercancel", () => {
    if (holdActiveBtn) cancelHold(false);
  });

  el.warrantDock.addEventListener("keydown", (e) => {
    const btn = e.target.closest("#btnStampWarrant");
    if (!btn || btn.disabled) return;
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      startHold(btn);
    }
  });

  el.warrantDock.addEventListener("keyup", (e) => {
    if (e.key === " " || e.key === "Enter") {
      if (holdActiveBtn) cancelHold(true);
    }
  });

  // ===========================
  // EVENT DELEGATION
  // ===========================

  el.caseSwitcher.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-case]");
    if (btn && btn.dataset.case !== state.caseId) loadCase(btn.dataset.case);
  });

  el.tabDesk.addEventListener("click", () => setMode("desk"));
  el.tabRookie.addEventListener("click", async () => {
    if (!state.rookie) await loadRookie();
    setMode("rookie");
  });

  el.mobTabSuspects.addEventListener("click", () => setMobilePage("suspects"));
  el.mobTabLedger.addEventListener("click", () => setMobilePage("ledger"));

  el.lineupList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-suspect]");
    if (!btn) return;
    state.activeSuspect = btn.dataset.suspect;
    state.error = "";
    renderLineup();
    renderRoomHeader();
    renderTape();
  });

  el.askForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendQuestion(el.questionInput.value);
  });

  el.starterRow.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-starter]");
    if (btn) sendQuestion(btn.dataset.starter);
  });

  document.addEventListener("click", (e) => {
    const fold = e.target.closest("[data-fold]");
    if (fold) {
      const key = fold.dataset.fold;
      if (state.expanded.has(key)) state.expanded.delete(key);
      else state.expanded.add(key);
      renderTape();
      renderBoard();
      if (state.mode === "rookie") renderRookie();
      return;
    }
    const ex = e.target.closest("[data-explain]");
    if (ex) explainLine(ex.dataset.explainSuspect, ex.dataset.explain);
  });

  el.tapeArea.addEventListener("click", (e) => {
    const pinBtn = e.target.closest("[data-pin]");
    if (pinBtn) {
      togglePin(pinBtn.dataset.pin);
      return;
    }
    const jumpBtn = e.target.closest("[data-jump]");
    if (jumpBtn) {
      state.activeSuspect = jumpBtn.dataset.jump;
      state.error = "";
      renderLineup();
      renderRoomHeader();
      renderTape();
    }
  });

  el.boardList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-unpin]");
    if (btn) togglePin(btn.dataset.unpin);
  });

  el.warrantDock.addEventListener("click", (e) => {
    if (e.target.closest("#btnViewVerdict")) {
      openReveal();
      return;
    }
    const cul = e.target.closest("[data-culprit]");
    if (cul) {
      state.selectedCulprit = cul.dataset.culprit;
      state.selectedExhibits.clear();
      const pins = (state.caseData?.pins || []).filter(
        (p) => p.container_name === state.selectedCulprit
      );
      for (const p of pins.slice(0, 2)) state.selectedExhibits.add(p.line_id);
      renderWarrantDock();
    }
  });

  el.warrantDock.addEventListener("change", (e) => {
    const cb = e.target.closest("[data-exhibit]");
    if (!cb) return;
    if (cb.checked) state.selectedExhibits.add(cb.dataset.exhibit);
    else state.selectedExhibits.delete(cb.dataset.exhibit);
  });

  el.revealBackdrop.addEventListener("click", (e) => {
    if (e.target === el.revealBackdrop) closeReveal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.revealOpen) closeReveal();
  });

  el.revealSheet.addEventListener("click", (e) => {
    if (e.target.closest("#btnCloseReveal")) {
      closeReveal();
      return;
    }
    const copyBtn = e.target.closest("#btnCopyShare");
    if (copyBtn) {
      const text = state.caseData?.warrant?.share_card || "";
      if (text) {
        const done = () => {
          copyBtn.textContent = "Copied";
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.textContent = "Copy result";
          }, 1800);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(() => {
            const ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
            done();
          });
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          done();
        }
      }
      return;
    }
    if (e.target.closest("#btnReplayCase")) {
      replayCase();
      return;
    }
    const next = e.target.closest("#btnNextCase");
    if (next) {
      loadCase(next.dataset.next);
    }
  });

  // ===========================
  // THE ROOKIE
  // ===========================

  function rookieLogRows(lines, pins) {
    const kept = new Set(pins || []);
    return (lines || [])
      .map(
        (ln) => `
          <div class="log-slip ${kept.has(ln.line_id) ? "pinned" : ""}">
            <div class="log-slip-top">
              <div class="log-meta">
                <span class="log-time">${escapeHtml(ln.time)}</span>
                <span class="log-id">${escapeHtml(ln.line_id)}</span>
              </div>
              ${kept.has(ln.line_id) ? '<span class="kept-tag">kept</span>' : ""}
            </div>
            ${logMessage(ln.message, `${state.caseId}|rookie|${ln.line_id}`)}
            <div class="log-slip-foot">
              ${explainBlock(ln.container_name, ln.line_id)}
            </div>
          </div>
        `
      )
      .join("");
  }

  function renderRookie() {
    const r = state.rookie;
    const busy = state.rookieBusy;
    el.rookieError.hidden = !state.rookieError;
    el.rookieError.textContent = state.rookieError || "";

    el.btnRookieWatch.hidden = !!r;
    el.btnRookieWatch.disabled = busy;
    el.btnRookieStep.hidden = !r || r.status === "proposed";
    el.btnRookieStep.disabled = busy;
    el.btnRookieRun.hidden = !r || r.status === "proposed";
    el.btnRookieRun.disabled = busy;
    el.btnRookieReset.hidden = !r;
    el.btnRookieReset.disabled = busy;

    const used = r ? r.questions_used : 0;
    el.rookieBudget.textContent = `${used}/10`;

    if (!r) {
      el.rookieBody.innerHTML = `
        <div class="ledger-empty">
          Click <strong>Watch Rookie</strong> to watch the rival AI detective read this case, write a plan, and question suspects on a 10-question budget.
        </div>
      `;
      return;
    }

    const plan = (r.plan || [])
      .map(
        (p) => `
          <li class="plan-item">
            <span class="plan-n">${escapeHtml(p.order)}</span>
            <span class="plan-who">${escapeHtml(p.suspect)}</span>
            <span class="plan-why">${escapeHtml(p.check)} — ${escapeHtml(p.why)}</span>
          </li>
        `
      )
      .join("");

    const notes = (r.notebook || [])
      .map(
        (n) => `
          <article class="note-entry">
            <div class="note-head">
              <span class="note-step">#${escapeHtml(n.step)}</span>
              <span class="note-who">${escapeHtml(n.suspect)}</span>
              <span class="note-q">${escapeHtml(n.question)}</span>
            </div>
            <p class="note-reply">“${escapeHtml(n.reply_text)}”</p>
            ${n.lines && n.lines.length ? `<div class="log-list">${rookieLogRows(n.lines, n.pins_kept)}</div>` : ""}
            <p class="note-reason">${escapeHtml(n.reasoning)}</p>
          </article>
        `
      )
      .join("");

    let proposal = "";
    const w = r.proposed_warrant;
    if (r.status === "proposed" && w) {
      const signed = state.caseData && state.caseData.warrant;
      proposal = `
        <section class="rookie-proposal">
          <div class="proposal-top">
            <div class="proposal-who">${escapeHtml(w.suspect)}</div>
            <span class="proposal-status">Proposed warrant · unsigned</span>
          </div>
          <p class="proposal-why">${escapeHtml(w.rationale)}</p>
          ${w.lines && w.lines.length ? `<div class="log-list">${rookieLogRows(w.lines, w.line_ids)}</div>` : ""}
          <div class="proposal-actions">
            <span class="dock-label">The Rookie can't sign. You decide.</span>
            ${
              signed
                ? '<button type="button" class="btn-ink" id="btnSeeVerdict">View Verdict</button>'
                : `<button type="button" class="btn-seal" id="btnSignRookie"${busy ? " disabled" : ""}>Sign Rookie's Warrant</button>`
            }
          </div>
        </section>
      `;
    }

    el.rookieBody.innerHTML = `
      ${proposal}
      <div class="rookie-columns">
        <section>
          <h2 class="rookie-section-title">Plan</h2>
          <ol class="plan-list">${plan}</ol>
        </section>
        <section>
          <h2 class="rookie-section-title">Notebook</h2>
          <div class="note-list">
            ${busy ? '<div class="tape-loading"><span class="pulse-dot"></span><span>Rookie is asking…</span></div>' : ""}
            ${notes || (!busy ? '<div class="ledger-empty">No questions yet. Take the next step.</div>' : "")}
            ${r.reasoning && r.status !== "proposed" ? `<p class="note-reason">${escapeHtml(r.reasoning)}</p>` : ""}
          </div>
        </section>
      </div>
    `;
  }

  async function rookieCall(path) {
    if (state.rookieBusy) return;
    state.rookieBusy = true;
    state.rookieError = "";
    renderRookie();
    try {
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/rookie/${path}`, { method: "POST" });
      state.rookie = data.rookie;
    } catch (err) {
      state.rookieError = err.message || "The Rookie could not continue.";
    } finally {
      state.rookieBusy = false;
      renderRookie();
    }
  }

  async function loadRookie() {
    try {
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/rookie`);
      state.rookie = data.rookie;
    } catch {
      state.rookie = null;
    }
  }

  async function signRookieWarrant() {
    const w = state.rookie && state.rookie.proposed_warrant;
    if (!w || state.rookieBusy) return;
    state.rookieBusy = true;
    renderRookie();
    try {
      for (const lid of w.line_ids || []) {
        const pinned = (state.caseData.pins || []).some((p) => p.line_id === lid);
        if (!pinned) {
          const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/pin`, {
            method: "POST",
            body: JSON.stringify({ line_id: lid }),
          });
          state.caseData.pins = data.pins;
        }
      }
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/warrant`, {
        method: "POST",
        body: JSON.stringify({ suspect: w.suspect, pin_ids: w.line_ids || [] }),
      });
      state.caseData.warrant = data.warrant;
      state.rookieBusy = false;
      renderAll();
      openReveal();
    } catch (err) {
      state.rookieBusy = false;
      state.rookieError = err.message || "Could not sign warrant.";
      renderRookie();
    }
  }

  el.btnRookieWatch.addEventListener("click", () => rookieCall("start"));
  el.btnRookieStep.addEventListener("click", () => rookieCall("step"));
  el.btnRookieRun.addEventListener("click", () => rookieCall("run"));
  el.btnRookieReset.addEventListener("click", () => rookieCall("reset"));
  el.rookieBody.addEventListener("click", (e) => {
    if (e.target.closest("#btnSignRookie")) signRookieWarrant();
    if (e.target.closest("#btnSeeVerdict")) openReveal();
  });

  async function init() {
    const [list, health] = await Promise.all([
      api("/api/cases"),
      api("/api/health").catch(() => ({})),
    ]);
    state.cases = list.cases || [];
    if (typeof health.max_questions_per_case === "number") {
      state.maxQuestions = health.max_questions_per_case;
    }
    await loadCase(state.cases[0]?.case_id || "case-01");
  }

  init().catch((err) => {
    el.tapeArea.innerHTML = `<div class="tape-error">${escapeHtml(err.message)}</div>`;
  });
})();
