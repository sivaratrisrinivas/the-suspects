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
    el.tabInterrogate.classList.toggle("active", next === "interrogate");
    el.tabInterrogate.setAttribute("aria-selected", String(next === "interrogate"));
    el.tabBoard.classList.toggle("active", next === "board" || next === "warrant");
    el.tabBoard.setAttribute("aria-selected", String(next === "board" || next === "warrant"));
    if (next === "board") renderBoard();
    if (next === "warrant") renderWarrant();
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
        `<div class="tape-empty">Tap a question above, or ask in plain words. Suspects only answer with real log lines.</div>`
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
              <span class="log-msg">${escapeHtml(ln.message)}</span>
              <button type="button" class="pin-btn ${isPinned ? "pinned" : ""}" data-pin="${escapeHtml(ln.line_id)}">
                ${isPinned ? "Pinned" : "Pin"}
              </button>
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

    el.boardList.innerHTML = pins
      .map(
        (ln) => `
          <div class="board-row">
            <span class="log-time">${escapeHtml(ln.time)}</span>
            <span class="board-svc">${escapeHtml(ln.container_name)}</span>
            <span class="log-id">${escapeHtml(ln.line_id)}</span>
            <span class="log-msg">${escapeHtml(ln.message)}</span>
            <button type="button" class="pin-btn" data-unpin="${escapeHtml(ln.line_id)}">Remove</button>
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
            <div class="eyebrow">WARRANT VERDICT · ${escapeHtml(c.label.toUpperCase())}</div>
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
          w.root_cause_excerpt
            ? `<div>
                <div class="eyebrow" style="margin-bottom:6px">SMOKING-GUN LOG LINE</div>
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
          <div class="eyebrow">ARREST WARRANT · ${escapeHtml(c.label.toUpperCase())}</div>
          <h2 class="sheet-title">Name the culprit</h2>
        </div>
        <button type="button" class="key-ghost" id="btnWarrantBack">← Board</button>
      </div>

      <div>
        <div class="eyebrow" style="margin-bottom:8px">1. PICK SUSPECT (MUST HAVE PINNED EVIDENCE)</div>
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
        <div class="eyebrow" style="margin-bottom:8px">2. ATTACH EXHIBITS</div>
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
        <span class="foot-hint">Signing reveals the real culprit and fault time.</span>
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

  async function init() {
    const list = await api("/api/cases");
    state.cases = list.cases || [];
    await loadCase(state.cases[0]?.case_id || "case-01");
  }

  init().catch((err) => {
    el.tapeArea.innerHTML = `<div class="tape-error">${escapeHtml(err.message)}</div>`;
  });
})();
