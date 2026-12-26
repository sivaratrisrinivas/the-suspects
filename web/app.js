(() => {
  const state = {
    cases: [],
    caseId: "case-01",
    caseData: null,
    activeSuspect: null,
    view: "interrogate", // "interrogate" | "board" | "warrant"
    loading: false,
    error: "",
    selectedCulprit: null,
    selectedExhibits: new Set(),
    rookie: null,
    rookieBusy: false,
    rookieError: "",
    notes: {}, // `${caseId}|${suspect}|${lineId}` -> {status, note, label}
    expanded: new Set(), // folded long log lines the player opened
  };

  const el = {
    caseSwitcher: document.getElementById("caseSwitcher"),
    tabInterrogate: document.getElementById("tabInterrogate"),
    tabBoard: document.getElementById("tabBoard"),
    pinBadge: document.getElementById("pinBadge"),
    viewInterrogate: document.getElementById("viewInterrogate"),
    viewBoard: document.getElementById("viewBoard"),
    viewWarrant: document.getElementById("viewWarrant"),
    lineupList: document.getElementById("lineupList"),
    activeSuspectName: document.getElementById("activeSuspectName"),
    caseMeta: document.getElementById("caseMeta"),
    caseSymptom: document.getElementById("caseSymptom"),
    askForm: document.getElementById("askForm"),
    questionInput: document.getElementById("questionInput"),
    askSubmit: document.getElementById("askSubmit"),
    starterRow: document.getElementById("starterRow"),
    tapeArea: document.getElementById("tapeArea"),
    boardList: document.getElementById("boardList"),
    boardHint: document.getElementById("boardHint"),
    btnOpenWarrant: document.getElementById("btnOpenWarrant"),
    btnBackToRoom: document.getElementById("btnBackToRoom"),
    warrantPaper: document.getElementById("warrantPaper"),
    tabRookie: document.getElementById("tabRookie"),
    viewRookie: document.getElementById("viewRookie"),
    rookieBudget: document.getElementById("rookieBudget"),
    rookieBody: document.getElementById("rookieBody"),
    rookieError: document.getElementById("rookieError"),
    btnRookieWatch: document.getElementById("btnRookieWatch"),
    btnRookieStep: document.getElementById("btnRookieStep"),
    btnRookieRun: document.getElementById("btnRookieRun"),
    btnRookieReset: document.getElementById("btnRookieReset"),
  };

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

  function pinnedSet() {
    const set = new Set();
    for (const p of state.caseData?.pins || []) set.add(p.line_id);
    return set;
  }

  function pinCountBySuspect(svc) {
    return (state.caseData?.pins || []).filter((p) => p.container_name === svc).length;
  }

  function setView(next) {
    state.view = next;
    el.viewInterrogate.classList.toggle("active", next === "interrogate");
    el.viewBoard.classList.toggle("active", next === "board");
    el.viewWarrant.classList.toggle("active", next === "warrant");
    el.viewRookie.classList.toggle("active", next === "rookie");
    el.tabInterrogate.classList.toggle("active", next === "interrogate");
    el.tabInterrogate.setAttribute("aria-selected", String(next === "interrogate"));
    el.tabBoard.classList.toggle("active", next === "board" || next === "warrant");
    el.tabBoard.setAttribute("aria-selected", String(next === "board" || next === "warrant"));
    el.tabRookie.classList.toggle("active", next === "rookie");
    el.tabRookie.setAttribute("aria-selected", String(next === "rookie"));
    if (next === "board") renderBoard();
    if (next === "warrant") renderWarrant();
    if (next === "rookie") renderRookie();
  }

  function renderCaseSwitcher() {
    el.caseSwitcher.innerHTML = state.cases
      .map(
        (c) =>
          `<button class="case-btn ${c.case_id === state.caseId ? "active" : ""}" data-case="${escapeHtml(c.case_id)}">${escapeHtml(c.label)}</button>`
      )
      .join("");
  }

  function renderPinBadge() {
    const n = (state.caseData?.pins || []).length;
    el.pinBadge.textContent = String(n);
    el.pinBadge.classList.toggle("has-pins", n > 0);
  }

  function renderLineup() {
    const suspects = state.caseData?.suspects || [];
    el.lineupList.innerHTML = suspects
      .map((s) => {
        const active = s.name === state.activeSuspect;
        const pins = pinCountBySuspect(s.name);
        return `
          <button class="suspect-btn ${active ? "active" : ""}" data-suspect="${escapeHtml(s.name)}">
            <span class="suspect-left">
              <span class="suspect-dot"></span>
              <span class="suspect-label">${escapeHtml(s.name)}</span>
            </span>
            ${pins ? `<span class="suspect-pins">${pins}</span>` : ""}
          </button>
        `;
      })
      .join("");
  }

  function renderRoomHeader() {
    const c = state.caseData;
    if (!c) return;
    el.activeSuspectName.textContent = state.activeSuspect || "—";
    el.caseMeta.textContent = `${c.title} · ${c.window_start}–${c.window_end} UTC`;
    el.caseSymptom.textContent = c.symptom;
    el.questionInput.placeholder = `Ask ${state.activeSuspect}…`;
    el.starterRow.innerHTML = (c.starters || [])
      .map(
        (q) =>
          `<button type="button" class="starter-key" data-starter="${escapeHtml(q)}" ${state.loading ? "disabled" : ""}>${escapeHtml(q)}</button>`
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
      return `<span class="log-msg">${escapeHtml(text)}</span>`;
    }
    const open = state.expanded.has(key);
    const shown = open ? text : head;
    return `<span class="log-msg"><span class="log-text ${open ? "open" : "folded"}">${escapeHtml(shown)}</span><button type="button" class="fold-btn" data-fold="${escapeHtml(key)}" aria-expanded="${open}">${open ? "Fold" : "Show full line"}</button></span>`;
  }

  // Plain-English note: shown only when the server says the faithfulness check passed.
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
    // Hidden by the faithfulness gate, or the request failed: no note text.
    return `<div class="explain-slot"><span class="explain-none">No plain note for this line.</span></div>`;
  }

  function rerenderNotes() {
    renderTape();
    renderBoard();
    renderRookie();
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
    } catch (err) {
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
      parts.push(
        ""
      );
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
            <div class="log-row">
              <span class="log-id">${escapeHtml(ln.line_id)}</span>
              <span class="log-time">${escapeHtml(ln.time)}</span>
              ${logMessage(ln.message, `${state.caseId}|tape|${ln.line_id}`)}
              <button type="button" class="pin-btn ${isPinned ? "pinned" : ""}" data-pin="${escapeHtml(ln.line_id)}">
                ${isPinned ? "Pinned" : "Pin"}
              </button>
              ${explainBlock(ln.container_name || svc, ln.line_id)}
            </div>
          `;
        })
        .join("");

      parts.push(`
        <article class="turn-block">
          <div class="turn-q">You · ${escapeHtml(t.question)}</div>
          <div class="turn-voice-row">
            <p class="turn-voice">“${escapeHtml(t.reply_text)}”</p>
            ${jump}
          </div>
          ${rows ? `<div class="log-tape">${rows}</div>` : ""}
        </article>
      `);
    }

    el.tapeArea.innerHTML = parts.join("");
  }

  function renderBoard() {
    const pins = state.caseData?.pins || [];
    if (!pins.length) {
      el.boardList.innerHTML = `<div class="board-empty">No lines pinned yet. Pin a log line while questioning a suspect.</div>`;
      el.boardHint.textContent = "Pin at least 1 log line to sign a warrant.";
      el.btnOpenWarrant.disabled = true;
      return;
    }

    const mismatches = state.caseData?.mismatches || [];
    const mismatchHtml = mismatches.length
      ? `
        <div class="mismatch-box" role="status">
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
            <div class="board-row">
              <span class="log-time">${escapeHtml(ln.time)}</span>
              <span class="board-svc">${escapeHtml(ln.container_name)}</span>
              <span class="log-id">${escapeHtml(ln.line_id)}</span>
              ${logMessage(ln.message, `${state.caseId}|board|${ln.line_id}`)}
              <button type="button" class="pin-btn" data-unpin="${escapeHtml(ln.line_id)}">Remove</button>
              ${explainBlock(ln.container_name, ln.line_id)}
            </div>
          `
        )
        .join("");

    const uniqueSuspects = new Set(pins.map((p) => p.container_name)).size;
    el.boardHint.textContent = `${pins.length} line${pins.length === 1 ? "" : "s"} pinned across ${uniqueSuspects} suspect${uniqueSuspects === 1 ? "" : "s"}.`;
    el.btnOpenWarrant.disabled = false;
    el.btnOpenWarrant.textContent = state.caseData?.warrant ? "View Verdict →" : "Sign Warrant →";
  }

  function renderWarrant() {
    const c = state.caseData;
    if (!c) return;

    if (c.warrant) {
      const w = c.warrant;
      const nextIds = state.cases.map((x) => x.case_id);
      const nextIdx = (nextIds.indexOf(state.caseId) + 1) % nextIds.length;
      const nextCaseId = nextIds[nextIdx];
      const nextLabel = state.cases[nextIdx]?.label || "Next Case";

      el.warrantPaper.innerHTML = `
        <div class="warrant-top">
          <div>
            <div class="slip-label">${escapeHtml(c.label)}</div>
            <h2 class="sheet-title">${w.correct ? "Right suspect." : "Wrong suspect."}</h2>
          </div>
          <div class="stamp ${w.correct ? "ok" : ""}">${w.correct ? "CAUGHT" : "MISSED"}</div>
        </div>

        <div class="verdict-grid">
          <div class="verdict-cell">
            <div class="verdict-k">Your warrant</div>
            <div class="verdict-v">${escapeHtml(w.accused)}</div>
            <div class="verdict-sub">${w.questions_asked} question${w.questions_asked === 1 ? "" : "s"} · exhibits ${escapeHtml(w.cited_pin_ids.join(", "))}</div>
          </div>
          <div class="verdict-cell">
            <div class="verdict-k">Real culprit</div>
            <div class="verdict-v">${escapeHtml(w.culprit)}</div>
            <div class="verdict-sub">Fault started at ${escapeHtml(w.inject_time)} UTC</div>
          </div>
        </div>

        ${
          w.reveal_story
            ? `<p class="reveal-story">${escapeHtml(w.reveal_story)}</p>`
            : ""
        }

        ${
          w.root_cause_excerpt && w.root_cause_excerpt !== "None"
            ? `<div>
                <div class="slip-label">Guilty log line</div>
                <div class="root-box">${escapeHtml(w.root_cause_excerpt)}</div>
              </div>`
            : ""
        }

        <div class="verdict-cell">
          <div class="verdict-k">Naive error-counter baseline</div>
          <div class="verdict-v">${escapeHtml(w.naive_baseline.service)} (${w.naive_baseline.error_lines.toLocaleString()} error lines)</div>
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
                <button type="button" class="key-ghost share-copy" id="btnCopyShare">Copy result</button>
              </div>`
            : ""
        }

        <div class="warrant-actions">
          <button type="button" class="key-ghost" id="btnReplayCase">Replay ${escapeHtml(c.label)}</button>
          <button type="button" class="key-dark" id="btnNextCase" data-next="${escapeHtml(nextCaseId)}">Open ${escapeHtml(nextLabel)} →</button>
        </div>
      `;
      return;
    }

    const pins = c.pins || [];
    const eligible = [...new Set(pins.map((p) => p.container_name))];
    if (!eligible.includes(state.selectedCulprit)) {
      state.selectedCulprit = eligible[0] || null;
    }
    const suspectPins = pins.filter((p) => p.container_name === state.selectedCulprit);
    if (state.selectedExhibits.size === 0 && suspectPins.length) {
      for (const p of suspectPins.slice(0, 2)) state.selectedExhibits.add(p.line_id);
    }

    el.warrantPaper.innerHTML = `
      <div class="warrant-top">
        <div>
          <div class="slip-label">${escapeHtml(c.label)}</div>
          <h2 class="sheet-title">Name the culprit</h2>
        </div>
        <button type="button" class="key-ghost" id="btnWarrantBack">← Board</button>
      </div>

      <div>
        <div class="slip-label">Suspect</div>
        <div class="culprit-grid">
          ${eligible
            .map(
              (svc) =>
                `<button type="button" class="culprit-pill ${svc === state.selectedCulprit ? "selected" : ""}" data-culprit="${escapeHtml(svc)}">${escapeHtml(svc)}</button>`
            )
            .join("")}
        </div>
      </div>

      <div>
        <div class="slip-label">Exhibits</div>
        <div class="exhibit-list">
          ${pins
            .map((ln) => {
              const checked = state.selectedExhibits.has(ln.line_id) ? "checked" : "";
              return `
                <label class="exhibit-item">
                  <input type="checkbox" data-exhibit="${escapeHtml(ln.line_id)}" ${checked} />
                  <span><strong>${escapeHtml(ln.container_name)}</strong> · ${escapeHtml(ln.time)} · ${escapeHtml(ln.line_id)} — ${escapeHtml(ln.message)}</span>
                </label>
              `;
            })
            .join("")}
        </div>
      </div>

      <div class="warrant-actions">
        <span class="foot-hint"></span>
        <button type="button" class="key-red" id="btnStampWarrant" ${!state.selectedCulprit ? "disabled" : ""}>
          Stamp Warrant
        </button>
      </div>
    `;
  }

  function renderAll() {
    renderCaseSwitcher();
    renderPinBadge();
    renderLineup();
    renderRoomHeader();
    renderTape();
    if (state.view === "board") renderBoard();
    if (state.view === "warrant") renderWarrant();
  }

  async function loadCase(caseId) {
    state.caseId = caseId;
    state.error = "";
    state.loading = false;
    state.selectedCulprit = null;
    state.selectedExhibits.clear();
    state.rookie = null;
    state.rookieError = "";
    const data = await api(`/api/cases/${encodeURIComponent(caseId)}`);
    state.caseData = data;
    state.activeSuspect = data.suspects[0]?.name || null;
    setView("interrogate");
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

  async function submitWarrant() {
    if (!state.selectedCulprit) return;
    const btn = document.getElementById("btnStampWarrant");
    if (btn) btn.disabled = true;
    try {
      const data = await api(`/api/cases/${encodeURIComponent(state.caseId)}/warrant`, {
        method: "POST",
        body: JSON.stringify({
          suspect: state.selectedCulprit,
          pin_ids: [...state.selectedExhibits],
        }),
      });
      state.caseData.warrant = data.warrant;
      renderWarrant();
    } catch (err) {
      alert(err.message || "Could not sign warrant.");
      if (btn) btn.disabled = false;
    }
  }

  async function replayCase() {
    await api(`/api/cases/${encodeURIComponent(state.caseId)}/reset`, { method: "POST" });
    await loadCase(state.caseId);
  }

  // Event delegation
  el.caseSwitcher.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-case]");
    if (btn && btn.dataset.case !== state.caseId) loadCase(btn.dataset.case);
  });

  el.tabInterrogate.addEventListener("click", () => setView("interrogate"));
  el.tabBoard.addEventListener("click", () => setView("board"));
  el.tabRookie.addEventListener("click", async () => {
    if (!state.rookie) await loadRookie();
    setView("rookie");
  });
  el.btnBackToRoom.addEventListener("click", () => setView("interrogate"));
  el.btnOpenWarrant.addEventListener("click", () => setView("warrant"));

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
      if (state.view === "board") renderBoard();
      if (state.view === "rookie") renderRookie();
      if (state.view === "warrant") renderWarrant();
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

  el.warrantPaper.addEventListener("click", (e) => {
    if (e.target.closest("#btnWarrantBack")) {
      setView("board");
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
      renderWarrant();
      return;
    }
    if (e.target.closest("#btnStampWarrant")) {
      submitWarrant();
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

  el.warrantPaper.addEventListener("change", (e) => {
    const cb = e.target.closest("[data-exhibit]");
    if (!cb) return;
    if (cb.checked) state.selectedExhibits.add(cb.dataset.exhibit);
    else state.selectedExhibits.delete(cb.dataset.exhibit);
  });


  function rookieLogRows(lines, pins) {
    const kept = new Set(pins || []);
    return (lines || [])
      .map(
        (ln) => '\n          <div class="log-row ' + (kept.has(ln.line_id) ? "kept" : "") + '">\n            <span class="log-id">' + escapeHtml(ln.line_id) + '</span>\n            <span class="log-time">' + escapeHtml(ln.time) + '</span>\n            ' + logMessage(ln.message, state.caseId + "|rookie|" + ln.line_id) + '\n            ' + (kept.has(ln.line_id) ? '<span class="kept-tag">kept</span>' : "") + explainBlock(ln.container_name, ln.line_id) + '\n          </div>'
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
    el.rookieBudget.textContent = used + "/10";

    if (!r) {
      el.rookieBody.innerHTML = '<p class="rookie-intro">Same briefing as you. 10 questions max. It proposes a warrant. Only you can sign.</p>';
      return;
    }

    const plan = (r.plan || [])
      .map(
        (p) => '<li class="plan-item"><span class="plan-n">' + escapeHtml(p.order) + '</span><span class="plan-who">' + escapeHtml(p.suspect) + '</span><span class="plan-check">' + escapeHtml(p.check) + '</span><span class="plan-why">' + escapeHtml(p.why) + '</span></li>'
      )
      .join("");

    const notes = (r.notebook || [])
      .map(
        (n) => '<article class="note-entry"><div class="note-head"><span class="note-step">' + escapeHtml(n.step) + '</span><span class="note-who">' + escapeHtml(n.suspect) + '</span><span class="note-q">' + escapeHtml(n.question) + '</span></div><p class="note-reply">' + escapeHtml(n.reply_text) + '</p>' + (n.lines && n.lines.length ? '<div class="log-tape">' + rookieLogRows(n.lines, n.pins_kept) + '</div>' : "") + '<p class="note-reason">' + escapeHtml(n.reasoning) + '</p></article>'
      )
      .join("");

    let proposal = "";
    const w = r.proposed_warrant;
    if (r.status === "proposed" && w) {
      const signed = state.caseData && state.caseData.warrant;
      proposal = '<section class="rookie-proposal"><div class="eyebrow">PROPOSED WARRANT · NOT SIGNED</div><div class="proposal-who">' + escapeHtml(w.suspect) + '</div><p class="proposal-why">' + escapeHtml(w.rationale) + '</p>' + (w.lines && w.lines.length ? '<div class="log-tape">' + rookieLogRows(w.lines, w.line_ids) + '</div>' : "") + '<div class="proposal-actions"><span class="foot-hint">The Rookie can\'t sign. You decide.</span>' + (signed ? '<button type="button" class="key-dark" id="btnSeeVerdict">See verdict →</button>' : '<button type="button" class="key-red" id="btnSignRookie"' + (busy ? " disabled" : "") + '>Sign Rookie\'s Warrant</button>') + '</div></section>';
    }

    const modeNote = r.mode === "stub" ? ' <span class="mode-note">offline stub</span>' : "";

    el.rookieBody.innerHTML =
      '<section class="rookie-block"><div class="eyebrow">PLAN' + modeNote + '</div><ol class="plan-list">' + plan + '</ol></section>' +
      '<section class="rookie-block"><div class="eyebrow">NOTEBOOK</div>' +
      (busy ? '<div class="tape-loading"><span class="pulse-dot"></span><span>Rookie is asking…</span></div>' : "") +
      (notes || (!busy ? '<p class="rookie-intro">No questions yet. Take the next step.</p>' : "")) +
      (r.reasoning && r.status !== "proposed" ? '<p class="note-reason current">' + escapeHtml(r.reasoning) + '</p>' : "") +
      '</section>' + proposal;
  }

  async function rookieCall(path) {
    if (state.rookieBusy) return;
    state.rookieBusy = true;
    state.rookieError = "";
    renderRookie();
    try {
      const data = await api('/api/cases/' + encodeURIComponent(state.caseId) + '/rookie/' + path, { method: "POST" });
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
      const data = await api('/api/cases/' + encodeURIComponent(state.caseId) + '/rookie');
      state.rookie = data.rookie;
    } catch (err) {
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
          const data = await api('/api/cases/' + encodeURIComponent(state.caseId) + '/pin', {
            method: "POST",
            body: JSON.stringify({ line_id: lid }),
          });
          state.caseData.pins = data.pins;
        }
      }
      const data = await api('/api/cases/' + encodeURIComponent(state.caseId) + '/warrant', {
        method: "POST",
        body: JSON.stringify({ suspect: w.suspect, pin_ids: w.line_ids || [] }),
      });
      state.caseData.warrant = data.warrant;
      state.rookieBusy = false;
      renderPinBadge();
      setView("warrant");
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
    if (e.target.closest("#btnSeeVerdict")) setView("warrant");
  });

  async function init() {
    const list = await api("/api/cases");
    state.cases = list.cases || [];
    await loadCase(state.cases[0]?.case_id || "case-01");
  }

  init().catch((err) => {
    el.tapeArea.innerHTML = `<div class="tape-error">${escapeHtml(err.message)}</div>`;
  });
})();
