/**
 * 日商簿記3級 精算表演習ロジック (v8)
 * - 30秒無操作で自動一時停止する2フェーズ・アクティブタイマー（解答時間・解説確認時間とも適用）
 * - 計測停止中はタイマーピル＋一時停止バナーで明確に通知（画面操作で即再開）
 * - 有効解答数（仕訳換算）の判定・記録：
 *   ① 必要な採点マスをすべて入力完了 AND ② 解答時間60秒(1分)以上 → 決算整理仕訳数(7〜12)を加算
 */

const state = {
  problems: [],
  currentProblem: null,
  currentIndex: -1,
  blankMap: new Map(),
  graded: false,
  inQuiz: false,

  // ActiveTimer instances (30s idle auto-pause)
  solveTimer: null,
  reviewTimer: null,
  elapsedSec: 0,
  reviewSec: 0,
  currentLogId: null,
  reviewCompleted: false,
  bypassUnloadWarning: false,
};

const el = {
  headerBrandLink: document.getElementById("header-brand-link"),
  headerBackListBtn: document.getElementById("header-back-list-btn"),
  headerBokiBtn: document.getElementById("header-boki-btn"),
  headerHomeBtn: document.getElementById("header-home-btn"),

  listScreen: document.getElementById("list-screen"),
  quizScreen: document.getElementById("quiz-screen"),
  problemGrid: document.getElementById("problem-grid"),
  totalProblemsCount: document.getElementById("total-problems-count"),
  totalAttemptsCount: document.getElementById("total-attempts-count"),
  coverageSummary: document.getElementById("coverage-summary"),
  validEquivSummary: document.getElementById("valid-equiv-summary"),
  passedCount: document.getElementById("passed-count"),
  unpassedCount: document.getElementById("unpassed-count"),
  randomAllBtn: document.getElementById("random-all-btn"),

  quizTitle: document.getElementById("quiz-title"),
  quizUnitBadge: document.getElementById("quiz-unit-badge"),
  quizTimerPill: document.getElementById("quiz-timer-pill"),
  idlePauseBanner: document.getElementById("idle-pause-banner"),
  resumeTimerBtn: document.getElementById("resume-timer-btn"),
  filledProgress: document.getElementById("filled-progress"),
  instructionText: document.getElementById("instruction-text"),
  adjList: document.getElementById("adj-list"),
  toggleAdjBtn: document.getElementById("toggle-adj-btn"),
  adjBody: document.getElementById("adj-body"),

  resultBanner: document.getElementById("result-banner"),
  resultJudgePill: document.getElementById("result-judge-pill"),
  resultScoreText: document.getElementById("result-score-text"),
  resultTimeBadge: document.getElementById("result-time-badge"),
  resultValidPill: document.getElementById("result-valid-pill"),
  resultSubText: document.getElementById("result-sub-text"),
  resultMentorAvatar: document.getElementById("result-mentor-avatar"),
  resultMentorComment: document.getElementById("result-mentor-comment"),
  resultRetryBtn: document.getElementById("result-retry-btn"),
  resultNextBtn: document.getElementById("result-next-btn"),

  wsTableBody: document.getElementById("ws-table-body"),
  calcMemo: document.getElementById("calc-memo"),
  gradeBtn: document.getElementById("grade-btn"),
  resetBtn: document.getElementById("reset-btn"),

  explainSection: document.getElementById("explain-section"),
  explainList: document.getElementById("explain-list"),
  reviewConfirmBox: document.getElementById("review-confirm-box"),
  reviewConfirmText: document.getElementById("review-confirm-text"),
  finishReviewBtn: document.getElementById("finish-review-btn"),
  bottomNextBtn: document.getElementById("bottom-next-btn"),
  bottomListBtn: document.getElementById("bottom-list-btn"),

  fabAdjBtn: document.getElementById("fab-adj-btn"),
  adjModal: document.getElementById("adj-modal"),
  closeModalBtn: document.getElementById("close-modal-btn"),
  modalAdjList: document.getElementById("modal-adj-list"),
};

const COLS = ["adj_dr", "adj_cr", "pl_dr", "pl_cr", "bs_dr", "bs_cr"];

/* ---------- Active Timer Helpers (30s Idle Auto-Pause) ---------- */
function renderTimerUI() {
  const isReviewPhase = state.graded && !state.reviewCompleted && state.reviewTimer && state.reviewTimer.isRunning();
  const isSolvePhase = state.inQuiz && !state.graded && state.solveTimer && state.solveTimer.isRunning();
  const isPaused = (isSolvePhase && state.solveTimer.isPaused()) || (isReviewPhase && state.reviewTimer.isPaused());

  el.idlePauseBanner.classList.toggle("hidden", !isPaused);
  el.quizTimerPill.classList.toggle("is-paused", isPaused);

  if (isPaused) {
    el.quizTimerPill.classList.remove("is-reviewing", "is-stopped");
    if (isReviewPhase) {
      el.quizTimerPill.textContent =
        `⏸ 停止中 解答${window.AppCommon.formatDuration(state.elapsedSec)}＋確認${window.AppCommon.formatDuration(state.reviewSec)}`;
    } else {
      el.quizTimerPill.textContent =
        `⏸ 停止中 ${window.AppCommon.formatDuration(state.elapsedSec)}`;
    }
    return;
  }

  if (isReviewPhase) {
    el.quizTimerPill.classList.remove("is-stopped");
    el.quizTimerPill.classList.add("is-reviewing");
    el.quizTimerPill.textContent =
      `⏱ 解答 ${window.AppCommon.formatDuration(state.elapsedSec)} ＋ 確認中 ${window.AppCommon.formatDuration(state.reviewSec)}`;
  } else if (state.graded && state.reviewCompleted) {
    el.quizTimerPill.classList.remove("is-reviewing");
    el.quizTimerPill.classList.add("is-stopped");
    const totalSec = state.elapsedSec + state.reviewSec;
    el.quizTimerPill.textContent = `⏱ 学習完了 ${window.AppCommon.formatDuration(totalSec)}`;
  } else {
    el.quizTimerPill.classList.remove("is-reviewing", "is-stopped");
    el.quizTimerPill.textContent = `⏱ ${window.AppCommon.formatDuration(state.elapsedSec)}`;
  }
}

function stopAllTimers() {
  if (state.solveTimer) {
    state.elapsedSec = state.solveTimer.stop();
  }
  if (state.reviewTimer) {
    state.reviewSec = state.reviewTimer.stop();
  }
  el.idlePauseBanner.classList.add("hidden");
  el.quizTimerPill.classList.remove("is-paused");
}

function initTimers() {
  if (!state.solveTimer) {
    state.solveTimer = window.AppCommon.createActiveTimer({
      onChange: ({ sec }) => {
        state.elapsedSec = sec;
        renderTimerUI();
      },
    });
  }
  if (!state.reviewTimer) {
    state.reviewTimer = window.AppCommon.createActiveTimer({
      onChange: ({ sec }) => {
        state.reviewSec = sec;
        renderTimerUI();
      },
      onAutosave: (sec, isRollback) => {
        if (state.currentLogId && !state.reviewCompleted) {
          window.AppCommon.updateStudyReviewSec(state.currentLogId, sec, Boolean(isRollback));
        }
      },
      autosaveSec: 5,
    });
  }
}

function startSolvePhase() {
  initTimers();
  stopAllTimers();
  state.elapsedSec = 0;
  state.reviewSec = 0;
  state.reviewCompleted = false;
  state.currentLogId = null;
  state.solveTimer.start(true);
  renderTimerUI();
}

function startReviewPhase() {
  initTimers();
  state.reviewSec = 0;
  state.reviewCompleted = false;
  state.reviewTimer.start(true);
  renderTimerUI();
}

function finalizeReview(explicit = true) {
  if (!state.graded || state.reviewCompleted || !state.currentLogId) return;
  if (state.reviewTimer) {
    state.reviewSec = state.reviewTimer.stop();
  }
  state.reviewCompleted = true;

  window.AppCommon.finishStudyReview(state.currentLogId, state.reviewSec);
  renderTimerUI();

  if (explicit && el.reviewConfirmBox) {
    const totalSec = state.elapsedSec + state.reviewSec;
    el.reviewConfirmBox.classList.add("is-done");
    el.reviewConfirmText.textContent =
      `✅ 解答・解説の確認を完了しました（今回学習時間：${window.AppCommon.formatDuration(totalSec)} ＝ 解答 ${window.AppCommon.formatDuration(state.elapsedSec)} ＋ 解説確認 ${window.AppCommon.formatDuration(state.reviewSec)}）`;
    el.finishReviewBtn.disabled = true;
    el.finishReviewBtn.textContent = "確認完了済み";
  }
}

/* ---------- Navigation Guard ---------- */
function isSolvingNow() {
  return state.inQuiz && !state.graded;
}

function confirmLeaveWhileSolving() {
  if (!isSolvingNow()) return true;
  if (state.solveTimer) state.solveTimer.suspendForDialog();
  const ok = confirm("解答中ですが、戻ってもよろしいですか？\n（入力した内容と経過時間は破棄されます）");
  if (!ok && state.solveTimer) {
    state.solveTimer.resumeFromDialog(true);
  }
  return ok;
}

function navigateToUrl(url, e) {
  if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)) return;
  if (e) e.preventDefault();
  if (!confirmLeaveWhileSolving()) return;
  finalizeReview(false);
  stopAllTimers();
  state.bypassUnloadWarning = true;
  window.location.href = url;
}

function navigateToList() {
  if (!confirmLeaveWhileSolving()) return;
  finalizeReview(false);
  stopAllTimers();
  renderListScreen();
}

/* ---------- Worksheet Blank Map ---------- */
function buildBlankMap(problem) {
  const selected = [];
  problem.rows.forEach((row, rIdx) => {
    const hasAdj = row.adj_dr !== 0 || row.adj_cr !== 0 || row.rtype === "extra";
    if (!hasAdj) return;
    const sectionOrder = row.rtype === "extra" ? 1 : 0;
    COLS.forEach((colKey) => {
      if (row[colKey] !== 0) {
        selected.push({ key: `${rIdx}:${colKey}`, sectionOrder, rIdx, colKey, expected: row[colKey] });
      }
    });
  });

  ["pl_dr", "pl_cr", "bs_dr", "bs_cr"].forEach((colKey) => {
    if (problem.net_income[colKey] !== 0) {
      selected.push({ key: `ni:${colKey}`, sectionOrder: 2, rIdx: 9999, colKey, expected: problem.net_income[colKey] });
    }
  });

  const colOrder = { adj_dr: 1, adj_cr: 2, pl_dr: 3, pl_cr: 4, bs_dr: 5, bs_cr: 6 };
  selected.sort((a, b) => a.sectionOrder - b.sectionOrder || a.rIdx - b.rIdx || colOrder[a.colKey] - colOrder[b.colKey]);

  const map = new Map();
  selected.forEach((item, idx) => {
    map.set(item.key, { num: String(idx + 1).padStart(2, "0"), expected: item.expected });
  });
  return map;
}

/* ---------- Modal Helpers ---------- */
function openAdjModal() {
  el.adjModal.classList.remove("hidden");
  document.body.classList.add("modal-open");
}

function closeAdjModal() {
  el.adjModal.classList.add("hidden");
  document.body.classList.remove("modal-open");
}

/* ---------- List Screen ---------- */
function renderListScreen() {
  finalizeReview(false);
  stopAllTimers();
  closeAdjModal();
  state.inQuiz = false;
  state.graded = false;

  el.quizScreen.classList.add("hidden");
  el.fabAdjBtn.classList.add("hidden");
  el.headerBackListBtn.classList.add("hidden");
  el.listScreen.classList.remove("hidden");
  document.body.classList.remove("in-seisanhyo-quiz");

  const progress = window.AppCommon.getSeisanhyoProgress();
  let passed = 0;

  el.problemGrid.innerHTML = "";

  state.problems.forEach((prob, idx) => {
    const blanks = buildBlankMap(prob);
    const p = progress[prob.id];
    const isPassed = Boolean(p && (p.bestTotal > 0 ? window.AppCommon.isPassScore(p.bestScore, p.bestTotal) : Number(p.bestRate) >= window.AppCommon.PASS_RATE));
    if (isPassed) passed += 1;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `problem-card ${isPassed ? "is-passed" : ""}`;

    const statusBadge = isPassed
      ? `<span class="badge badge-green">合格済み</span>`
      : `<span class="badge badge-gray">未合格</span>`;

    const bestHtml = p
      ? `<span class="score-record-val">${window.AppCommon.formatScoreLabel(p.bestScore, p.bestTotal, p.bestRate)}</span>
         <span class="score-time-chip">${window.AppCommon.formatDuration(p.bestTimeSec)}</span>`
      : `<span class="score-record-val is-empty">未挑戦</span>`;

    const lastHtml = p
      ? `<span class="score-record-val">${window.AppCommon.formatScoreLabel(p.lastScore, p.lastTotal, p.lastRate)}</span>
         <span class="score-time-chip">${window.AppCommon.formatDuration(p.lastTimeSec)}</span>`
      : `<span class="score-record-val is-empty">未挑戦</span>`;

    btn.innerHTML = `
      <div class="problem-card-head">
        <span class="problem-num">${escapeHtml(prob.title)}</span>
        ${statusBadge}
      </div>
      <div class="problem-meta">
        <span>決算整理：${prob.adjustments.length}問（仕訳換算）</span>
        <span>入力：${blanks.size}マス（単位：${escapeHtml(prob.unit)}）</span>
      </div>
      <div class="score-records">
        <div class="score-record-row">
          <span class="score-record-label">過去最高</span>
          <div class="score-record-right">${bestHtml}</div>
        </div>
        <div class="score-record-row">
          <span class="score-record-label">前回</span>
          <div class="score-record-right">${lastHtml}</div>
        </div>
      </div>
    `;
    btn.addEventListener("click", () => startProblem(idx));
    el.problemGrid.appendChild(btn);
  });

  const analytics = window.AppCommon.getSeisanhyoAnalytics(state.problems.length);
  el.totalProblemsCount.textContent = state.problems.length;
  el.totalAttemptsCount.textContent = analytics.totalAttempts;
  el.coverageSummary.textContent = `${analytics.uniqueSolved} / ${analytics.totalProblems}問（${analytics.coverageRate.toFixed(1)}%）`;
  el.validEquivSummary.textContent = `${analytics.validJournalEquiv}（有効 ${analytics.validCount}回）`;
  el.passedCount.textContent = passed;
  el.unpassedCount.textContent = state.problems.length - passed;
  window.scrollTo(0, 0);
}

/* ---------- Exercise Screen ---------- */
function startProblem(index) {
  const prob = state.problems[index];
  if (!prob) return;

  finalizeReview(false);
  closeAdjModal();
  state.currentProblem = prob;
  state.currentIndex = index;
  state.blankMap = buildBlankMap(prob);
  state.graded = false;
  state.inQuiz = true;

  el.listScreen.classList.add("hidden");
  el.quizScreen.classList.remove("hidden");
  document.body.classList.add("in-seisanhyo-quiz");
  el.fabAdjBtn.classList.remove("hidden");
  el.headerBackListBtn.classList.remove("hidden");

  el.quizTitle.textContent = `精算表 ${prob.title}`;
  el.quizUnitBadge.textContent = `単位：${prob.unit}`;
  el.instructionText.textContent = `${prob.instruction}（番号がある ${state.blankMap.size} マスに半角数字で金額を入力してください・70%以上で合格）`;

  const adjHtml = prob.adjustments
    .map((a) => `<li>${escapeHtml(a.question)}</li>`)
    .join("");
  el.adjList.innerHTML = adjHtml;
  el.modalAdjList.innerHTML = adjHtml;
  el.adjBody.classList.remove("hidden");
  el.toggleAdjBtn.textContent = "折りたたむ";

  el.resultBanner.classList.add("hidden");
  el.explainSection.classList.add("hidden");
  el.calcMemo.value = "";

  el.gradeBtn.disabled = false;
  el.gradeBtn.textContent = "採点して解説を見る";
  el.resetBtn.disabled = false;

  el.reviewConfirmBox.classList.remove("is-done");
  el.reviewConfirmText.textContent =
    "解答・解説を確認しています（確認時間も累積学習時間として計測中／30秒無操作で自動停止）。確認が終わったら右のボタンを押してください。";
  el.finishReviewBtn.disabled = false;
  el.finishReviewBtn.textContent = "✅ 解答・解説を確認し終わった";

  const isLast = index >= state.problems.length - 1;
  el.resultNextBtn.textContent = isLast ? "問題選択に戻る" : "次の問題へ →";
  el.bottomNextBtn.textContent = isLast ? "問題選択に戻る" : "次の問題へ進む →";
  el.bottomListBtn.classList.toggle("hidden", isLast);

  renderWorksheetTable(prob);
  updateFilledProgress();
  startSolvePhase();
  window.scrollTo(0, 0);
}

function createInputCellHtml(mapKey, blank, ariaLabel) {
  return `
    <div class="input-box-inner">
      <div class="input-meta-bar">
        <span class="cell-num-tag">${blank.num}</span>
      </div>
      <input type="text" class="amt-input graded-input" inputmode="numeric" maxlength="16" autocomplete="off"
             data-blank-key="${mapKey}" aria-label="${escapeHtml(ariaLabel)}" />
      <div class="correct-hint hidden"></div>
    </div>
  `;
}

function createTotalInputCellHtml(colKey, label) {
  return `
    <div class="input-box-inner">
      <input type="text" class="amt-input total-memo-input" inputmode="numeric" maxlength="16" autocomplete="off"
             data-total-input="${colKey}" placeholder="任意" aria-label="${escapeHtml(label)} 合計（採点対象外）" />
      <div class="total-ref-hint hidden" data-total-ref="${colKey}"></div>
    </div>
  `;
}

function renderWorksheetTable(prob) {
  const tbRows = [];
  const extraRows = [];
  prob.rows.forEach((row, rIdx) => {
    if (row.rtype === "extra") extraRows.push({ row, rIdx });
    else tbRows.push({ row, rIdx });
  });

  const frag = document.createDocumentFragment();

  const createRowTr = (row, rIdx) => {
    const tr = document.createElement("tr");
    const cells = [
      { type: "account", text: row.name },
      { type: "tb", val: row.tb_dr, sep: false },
      { type: "tb", val: row.tb_cr, sep: true },
      { type: "col", key: "adj_dr", val: row.adj_dr, sep: false },
      { type: "col", key: "adj_cr", val: row.adj_cr, sep: true },
      { type: "col", key: "pl_dr", val: row.pl_dr, sep: false },
      { type: "col", key: "pl_cr", val: row.pl_cr, sep: true },
      { type: "col", key: "bs_dr", val: row.bs_dr, sep: false },
      { type: "col", key: "bs_cr", val: row.bs_cr, sep: false },
    ];

    cells.forEach((c) => {
      const td = document.createElement("td");
      if (c.type === "account") {
        td.className = "col-account";
        td.textContent = c.text;
      } else if (c.type === "tb") {
        td.className = `num-cell ${c.sep ? "col-sep" : ""}`;
        if (c.val !== 0) td.textContent = window.AppCommon.formatNumber(c.val);
      } else {
        const mapKey = `${rIdx}:${c.key}`;
        const blank = state.blankMap.get(mapKey);
        if (blank) {
          td.className = `cell-input-wrap ${c.sep ? "col-sep" : ""}`;
          td.dataset.blankKey = mapKey;
          td.innerHTML = createInputCellHtml(mapKey, blank, `${row.name} ${blank.num}`);
        } else {
          td.className = `num-cell ${c.sep ? "col-sep" : ""}`;
          if (c.val !== 0) td.textContent = window.AppCommon.formatNumber(c.val);
        }
      }
      tr.appendChild(td);
    });
    return tr;
  };

  tbRows.forEach(({ row, rIdx }) => frag.appendChild(createRowTr(row, rIdx)));

  const tbTotTr = document.createElement("tr");
  tbTotTr.className = "row-tb-total";
  tbTotTr.innerHTML = `
    <td class="col-account">残高試算表 合計</td>
    <td class="num-cell">${window.AppCommon.formatNumber(prob.totals.tb_dr)}</td>
    <td class="num-cell col-sep">${window.AppCommon.formatNumber(prob.totals.tb_cr)}</td>
    <td></td><td class="col-sep"></td>
    <td></td><td class="col-sep"></td>
    <td></td><td></td>
  `;
  frag.appendChild(tbTotTr);

  extraRows.forEach(({ row, rIdx }) => frag.appendChild(createRowTr(row, rIdx)));

  const niTr = document.createElement("tr");
  niTr.className = "row-ni";
  const niCells = [
    { type: "account", text: prob.net_income.label },
    { type: "blank", sep: false },
    { type: "blank", sep: true },
    { type: "blank", sep: false },
    { type: "blank", sep: true },
    { type: "ni", key: "pl_dr", sep: false },
    { type: "ni", key: "pl_cr", sep: true },
    { type: "ni", key: "bs_dr", sep: false },
    { type: "ni", key: "bs_cr", sep: false },
  ];
  niCells.forEach((c) => {
    const td = document.createElement("td");
    if (c.type === "account") {
      td.className = "col-account";
      td.textContent = c.text;
    } else if (c.type === "blank") {
      td.className = c.sep ? "col-sep" : "";
    } else {
      const mapKey = `ni:${c.key}`;
      const blank = state.blankMap.get(mapKey);
      if (blank) {
        td.className = `cell-input-wrap ${c.sep ? "col-sep" : ""}`;
        td.dataset.blankKey = mapKey;
        td.innerHTML = createInputCellHtml(mapKey, blank, `${prob.net_income.label} ${blank.num}`);
      } else {
        td.className = `num-cell ${c.sep ? "col-sep" : ""}`;
      }
    }
    niTr.appendChild(td);
  });
  frag.appendChild(niTr);

  const grandTr = document.createElement("tr");
  grandTr.className = "row-grand-total";
  grandTr.id = "grand-total-row";
  grandTr.innerHTML = `
    <td class="col-account">合計<span class="total-row-sub">任意入力・採点外</span></td>
    <td class="num-cell">${window.AppCommon.formatNumber(prob.totals.tb_dr)}</td>
    <td class="num-cell col-sep">${window.AppCommon.formatNumber(prob.totals.tb_cr)}</td>
    <td class="cell-total-input">${createTotalInputCellHtml("adj_dr", "修正記入 借方")}</td>
    <td class="cell-total-input col-sep">${createTotalInputCellHtml("adj_cr", "修正記入 貸方")}</td>
    <td class="cell-total-input">${createTotalInputCellHtml("pl_dr", "損益計算書 借方")}</td>
    <td class="cell-total-input col-sep">${createTotalInputCellHtml("pl_cr", "損益計算書 貸方")}</td>
    <td class="cell-total-input">${createTotalInputCellHtml("bs_dr", "貸借対照表 借方")}</td>
    <td class="cell-total-input">${createTotalInputCellHtml("bs_cr", "貸借対照表 貸方")}</td>
  `;
  frag.appendChild(grandTr);

  el.wsTableBody.innerHTML = "";
  el.wsTableBody.appendChild(frag);

  const allInputs = Array.from(el.wsTableBody.querySelectorAll(".amt-input"));
  allInputs.forEach((inp, idx) => {
    const isGraded = inp.classList.contains("graded-input");
    let lastCompEndAt = 0;
    inp.addEventListener("input", (e) => {
      if (e.isComposing) return;
      window.AppCommon.applyCurrencyFormatWithCaret(inp);
      if (isGraded) updateFilledProgress();
    });
    inp.addEventListener("compositionend", () => {
      lastCompEndAt = Date.now();
      window.AppCommon.applyCurrencyFormatWithCaret(inp);
      if (isGraded) updateFilledProgress();
    });
    inp.addEventListener("keydown", (e) => {
      if (window.AppCommon.handleCurrencyCommaDeletion(e, inp)) {
        if (isGraded) updateFilledProgress();
        return;
      }
      if (e.key === "Enter" && !window.AppCommon.isImeEnterEvent(e, lastCompEndAt)) {
        e.preventDefault();
        if (idx + 1 < allInputs.length) {
          allInputs[idx + 1].focus();
        } else {
          el.gradeBtn.focus();
        }
      }
    });
  });
}

function getGradedInputStats() {
  const inputs = Array.from(el.wsTableBody.querySelectorAll(".graded-input"));
  const filled = inputs.filter((i) => window.AppCommon.parseCurrencyInput(i.value) !== null).length;
  return { inputs, filled, total: inputs.length };
}

function updateFilledProgress() {
  const { filled, total } = getGradedInputStats();
  el.filledProgress.textContent = `入力済 ${filled} / ${total} マス`;
}

function gradeCurrentProblem() {
  if (!state.currentProblem || state.graded) return;

  const { inputs, filled, total } = getGradedInputStats();
  const unfilled = total - filled;
  if (unfilled > 0) {
    if (state.solveTimer) state.solveTimer.suspendForDialog();
    const ok = confirm(`まだ未入力の採点マスが ${unfilled} 個あります。このまま採点して解説を見ますか？\n（※全マス入力完了でない場合、有効解答数（仕訳換算）のカウント対象外になります）`);
    if (!ok) {
      if (state.solveTimer) state.solveTimer.resumeFromDialog(true);
      return;
    }
  }

  // Stop solve timer and lock active solving seconds
  state.graded = true;
  if (state.solveTimer) {
    state.elapsedSec = state.solveTimer.stop();
  }
  const prob = state.currentProblem;
  const allFieldsFilled = unfilled === 0;
  let correctCount = 0;

  inputs.forEach((inp) => {
    inp.value = window.AppCommon.formatCurrencyInput(inp.value);
    window.AppCommon.updateInputFontScale(inp);
    const key = inp.dataset.blankKey;
    const blank = state.blankMap.get(key);
    const td = inp.closest("td");
    const hint = td.querySelector(".correct-hint");
    const userVal = window.AppCommon.parseCurrencyInput(inp.value);

    inp.disabled = true;

    if (userVal !== null && userVal === blank.expected) {
      correctCount += 1;
      td.classList.add("cell-correct");
    } else {
      td.classList.add("cell-wrong");
      hint.textContent = `正解: ${window.AppCommon.formatNumber(blank.expected)}`;
      hint.classList.remove("hidden");
    }
  });

  const totalInputs = Array.from(el.wsTableBody.querySelectorAll(".total-memo-input"));
  totalInputs.forEach((inp) => {
    inp.value = window.AppCommon.formatCurrencyInput(inp.value);
    window.AppCommon.updateInputFontScale(inp);
    inp.disabled = true;

    const colKey = inp.dataset.totalInput;
    const expectedTot = prob.totals[colKey];
    const userVal = window.AppCommon.parseCurrencyInput(inp.value);
    const refEl = el.wsTableBody.querySelector(`[data-total-ref="${colKey}"]`);
    if (refEl) {
      if (userVal !== null && userVal === expectedTot) {
        refEl.textContent = `✓ 一致 (${window.AppCommon.formatNumber(expectedTot)})`;
        refEl.classList.add("is-match");
      } else {
        refEl.textContent = `正解: ${window.AppCommon.formatNumber(expectedTot)}`;
      }
      refEl.classList.remove("hidden");
    }
  });

  const rate = window.AppCommon.calcRate1(correctCount, total);
  const saved = window.AppCommon.saveSeisanhyoResult(
    prob.id,
    prob.title,
    correctCount,
    total,
    state.elapsedSec,
    {
      allFieldsFilled,
      adjustmentCount: prob.adjustments.length,
    }
  );
  const rec = saved.record;
  const log = saved.log;
  state.currentLogId = saved.logId;

  const feedback = window.AppCommon.getOzawaGradeFeedback(correctCount, total);

  el.resultBanner.classList.remove("hidden", "is-pass", "is-fail");
  el.resultBanner.classList.add(feedback.passed ? "is-pass" : "is-fail");
  el.resultJudgePill.textContent = feedback.judgeLabel;
  el.resultScoreText.textContent = `${correctCount} / ${total}点（${window.AppCommon.formatRateText(rate)}）`;
  el.resultTimeBadge.textContent = `⏱ 解答 ${window.AppCommon.formatDuration(state.elapsedSec)}`;

  el.resultValidPill.classList.remove("is-valid", "is-invalid");
  if (!saved.logId) {
    el.resultValidPill.classList.add("is-invalid");
    el.resultValidPill.textContent = "保存失敗（学習記録に未反映）";
  } else if (log.isValidAnswer) {
    el.resultValidPill.classList.add("is-valid");
    el.resultValidPill.textContent = `有効解答（仕訳換算）+${log.validJournalEquiv}`;
  } else {
    el.resultValidPill.classList.add("is-invalid");
    const reasonStr = (log.invalidReasons || []).join("・");
    el.resultValidPill.textContent = `有効解答対象外（${reasonStr || "条件未達"}）`;
  }

  el.resultSubText.textContent =
    `過去最高：${window.AppCommon.formatScoreLabel(rec.bestScore, rec.bestTotal, rec.bestRate)} / ${window.AppCommon.formatDuration(rec.bestTimeSec)}（演習 ${rec.attempts}回目）`;

  window.AppCommon.setOzawaAvatar(el.resultMentorAvatar, feedback.mood);
  el.resultMentorComment.textContent = feedback.text;

  el.gradeBtn.disabled = true;
  el.gradeBtn.textContent = "採点済み（下で解説を確認できます）";
  el.resetBtn.disabled = true;

  renderExplanations(prob);
  el.explainSection.classList.remove("hidden");

  startReviewPhase();
  el.resultBanner.scrollIntoView({ behavior: "smooth", block: "start" });
}

function handleResetClick() {
  if (state.graded || state.currentIndex < 0) return;
  if (state.solveTimer) state.solveTimer.suspendForDialog();
  const ok = confirm("入力した金額（合計欄・計算メモ含む）をすべてリセットしてもよろしいですか？\n（※タイマーはリセットされません）");
  if (state.solveTimer) state.solveTimer.resumeFromDialog(true);
  if (!ok) return;

  const allInputs = Array.from(el.wsTableBody.querySelectorAll(".amt-input"));
  allInputs.forEach((inp) => {
    inp.value = "";
    window.AppCommon.updateInputFontScale(inp);
  });
  el.calcMemo.value = "";
  updateFilledProgress();
}

function renderExplanations(prob) {
  el.explainList.innerHTML = "";
  prob.adjustments.forEach((adj) => {
    const card = document.createElement("div");
    card.className = "explain-card";
    const subBoxes = [];
    if (adj.calc_adj && adj.calc_adj.trim()) {
      subBoxes.push(`
        <div class="explain-subbox">
          <span class="explain-sublabel">修正記入の計算（途中式）</span>
          <p class="explain-subtext">${escapeHtml(adj.calc_adj)}</p>
        </div>
      `);
    }
    if (adj.calc_wk && adj.calc_wk.trim()) {
      subBoxes.push(`
        <div class="explain-subbox">
          <span class="explain-sublabel">精算表（P/L・B/S）の計算解説</span>
          <p class="explain-subtext">${escapeHtml(adj.calc_wk)}</p>
        </div>
      `);
    }
    const gridHtml = subBoxes.length > 0 ? `<div class="explain-grid">${subBoxes.join("")}</div>` : "";
    card.innerHTML = `
      <p class="explain-q">(${adj.no}) ${escapeHtml(adj.question)}</p>
      <div class="explain-journal">${escapeHtml(adj.journal || "（仕訳データなし）")}</div>
      ${gridHtml}
    `;
    el.explainList.appendChild(card);
  });
}

function goNextProblem() {
  finalizeReview(false);
  if (!state.problems.length) return;
  if (state.currentIndex >= state.problems.length - 1) {
    renderListScreen();
    return;
  }
  startProblem(state.currentIndex + 1);
}

function startRandomProblem() {
  if (!state.problems.length) return;
  const idx = Math.floor(Math.random() * state.problems.length);
  startProblem(idx);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Navigation & Guard listeners
el.headerBrandLink.addEventListener("click", (e) => navigateToUrl("index.html", e));
el.headerHomeBtn.addEventListener("click", (e) => navigateToUrl("index.html", e));
el.headerBokiBtn.addEventListener("click", (e) => navigateToUrl("boki3.html", e));
el.headerBackListBtn.addEventListener("click", navigateToList);
el.bottomListBtn.addEventListener("click", navigateToList);

el.resumeTimerBtn.addEventListener("click", () => {
  if (state.solveTimer && state.solveTimer.isRunning()) state.solveTimer.resume();
  if (state.reviewTimer && state.reviewTimer.isRunning()) state.reviewTimer.resume();
});

window.addEventListener("pagehide", () => {
  if (state.graded && !state.reviewCompleted && state.currentLogId && state.reviewTimer) {
    window.AppCommon.updateStudyReviewSec(state.currentLogId, state.reviewTimer.getEffectiveSeconds());
  }
});

window.addEventListener("beforeunload", (e) => {
  if (state.graded && !state.reviewCompleted && state.currentLogId && state.reviewTimer) {
    window.AppCommon.updateStudyReviewSec(state.currentLogId, state.reviewTimer.getEffectiveSeconds());
  }
  if (isSolvingNow() && !state.bypassUnloadWarning) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Quiz controls
el.randomAllBtn.addEventListener("click", startRandomProblem);
el.gradeBtn.addEventListener("click", gradeCurrentProblem);
el.resetBtn.addEventListener("click", handleResetClick);
el.finishReviewBtn.addEventListener("click", () => finalizeReview(true));
el.resultRetryBtn.addEventListener("click", () => {
  finalizeReview(false);
  startProblem(state.currentIndex);
});
el.resultNextBtn.addEventListener("click", goNextProblem);
el.bottomNextBtn.addEventListener("click", goNextProblem);

el.toggleAdjBtn.addEventListener("click", () => {
  const isHidden = el.adjBody.classList.toggle("hidden");
  el.toggleAdjBtn.textContent = isHidden ? "問題文を開く" : "折りたたむ";
});

el.fabAdjBtn.addEventListener("click", openAdjModal);
el.closeModalBtn.addEventListener("click", closeAdjModal);
el.adjModal.addEventListener("click", (e) => {
  if (e.target === el.adjModal) closeAdjModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !el.adjModal.classList.contains("hidden")) {
    closeAdjModal();
  }
});

async function init() {
  try {
    const res = await fetch("./data/seisanhyo_data.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.problems = await res.json();
    renderListScreen();
  } catch (err) {
    el.problemGrid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1;">
        <strong>問題データの読み込みに失敗しました。</strong><br>
        ローカルで確認する場合は、VS Codeのターミナルで <code>python -m http.server 8000</code> を実行し、ブラウザで <code>http://localhost:8000</code> を開いてください。
      </div>
    `;
    console.error(err);
  }
}

window.addEventListener("pageshow", (e) => {
  if (e.persisted && !state.inQuiz && state.problems.length > 0) {
    renderListScreen();
  }
});

window.addEventListener("storage", () => {
  if (!state.inQuiz && state.problems.length > 0) {
    renderListScreen();
  }
});

init();
