/**
 * 経営分析演習ロジック (v8)
 * - 4社 × 42テーマ ＝ 168問（ツルハコード E03464 対応）
 * - 30秒無操作で自動一時停止する2フェーズ・アクティブタイマー（解答時間・解説確認時間とも適用）
 * - 計測停止中はタイマーピル＋一時停止バナーで明示（画面操作で即再開）
 * - 企業は完全ランダム決定（連続演習ターン中は1社固定）・解答前に有価証券報告書準備画面を表示
 * - 正誤非表示で「あなたの解答」「模範解答」「途中式」を比較表示
 */

const state = {
  companies: [],
  templates: [],
  questions: [],
  questionMap: new Map(),

  setupMode: "list",
  activeChapterFilter: "all",
  selectedQids: new Set(),
  randomChapters: new Set(),
  lastConfig: null,

  phase: "setup",
  turnCompany: null,
  turnQueue: [],
  turnIdx: 0,
  turnRecords: [],

  answered: false,
  currentLogId: null,
  solveTimer: null,
  reviewTimer: null,
  solveSec: 0,
  reviewSec: 0,
  bypassUnloadWarning: false,
};

const el = {
  headerBrandLink: document.getElementById("header-brand-link"),
  headerBackSetupBtn: document.getElementById("header-back-setup-btn"),
  headerHomeBtn: document.getElementById("header-home-btn"),

  setupScreen: document.getElementById("setup-screen"),
  prepScreen: document.getElementById("prep-screen"),
  quizScreen: document.getElementById("quiz-screen"),
  summaryScreen: document.getElementById("summary-screen"),

  keieiAttemptsSummary: document.getElementById("keiei-attempts-summary"),
  keieiCoverageSummary: document.getElementById("keiei-coverage-summary"),
  keieiTemplateSummary: document.getElementById("keiei-template-summary"),
  tabListBtn: document.getElementById("tab-list-btn"),
  tabRandomBtn: document.getElementById("tab-random-btn"),
  listPanel: document.getElementById("list-panel"),
  randomPanel: document.getElementById("random-panel"),

  chapterFilterChips: document.getElementById("chapter-filter-chips"),
  selectedCountLabel: document.getElementById("selected-count-label"),
  clearSelectionBtn: document.getElementById("clear-selection-btn"),
  startSelectedBtn: document.getElementById("start-selected-btn"),
  keieiTemplateList: document.getElementById("keiei-template-list"),

  randomChapterGrid: document.getElementById("random-chapter-grid"),
  randomSelectAllBtn: document.getElementById("random-select-all-btn"),
  randomDeselectAllBtn: document.getElementById("random-deselect-all-btn"),
  randomCountInput: document.getElementById("random-count-input"),
  randomAvailableBox: document.getElementById("random-available-box"),
  randomWarnBox: document.getElementById("random-warn-box"),
  randomWarnText: document.getElementById("random-warn-text"),
  randomUseMaxBtn: document.getElementById("random-use-max-btn"),
  startRandomBtn: document.getElementById("start-random-btn"),

  prepCodeBadge: document.getElementById("prep-code-badge"),
  prepCompanyName: document.getElementById("prep-company-name"),
  prepCompanyPeriod: document.getElementById("prep-company-period"),
  prepCountBadge: document.getElementById("prep-count-badge"),
  prepChaptersBadge: document.getElementById("prep-chapters-badge"),
  prepStartBtn: document.getElementById("prep-start-btn"),
  prepBackBtn: document.getElementById("prep-back-btn"),

  quizCompanyLabel: document.getElementById("quiz-company-label"),
  quizProgressBadge: document.getElementById("quiz-progress-badge"),
  quizTimerPill: document.getElementById("quiz-timer-pill"),
  idlePauseBanner: document.getElementById("keiei-idle-pause-banner"),
  resumeTimerBtn: document.getElementById("keiei-resume-timer-btn"),
  quizChapterBadge: document.getElementById("quiz-chapter-badge"),
  quizQidBadge: document.getElementById("quiz-qid-badge"),
  quizQuestionText: document.getElementById("quiz-question-text"),
  quizSignBtn: document.getElementById("quiz-sign-btn"),
  quizAnswerInput: document.getElementById("quiz-answer-input"),
  quizUnitLabel: document.getElementById("quiz-unit-label"),
  submitAnswerBtn: document.getElementById("submit-answer-btn"),

  revealCard: document.getElementById("reveal-card"),
  revealUserVal: document.getElementById("reveal-user-val"),
  revealModelVal: document.getElementById("reveal-model-val"),
  revealFormulaText: document.getElementById("reveal-formula-text"),
  revealConfirmNote: document.getElementById("reveal-confirm-note"),
  confirmReviewBtn: document.getElementById("confirm-review-btn"),

  summaryCompanyTitle: document.getElementById("summary-company-title"),
  summaryMentorAvatar: document.getElementById("summary-mentor-avatar"),
  summaryMentorText: document.getElementById("summary-mentor-text"),
  summaryStatCount: document.getElementById("summary-stat-count"),
  summaryStatSolve: document.getElementById("summary-stat-solve"),
  summaryStatReview: document.getElementById("summary-stat-review"),
  summaryStatTotal: document.getElementById("summary-stat-total"),
  summaryLogList: document.getElementById("summary-log-list"),
  summaryRetrySameBtn: document.getElementById("summary-retry-same-btn"),
  summaryBackSetupBtn: document.getElementById("summary-back-setup-btn"),
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- Active Timer Management (30s Idle Auto-Pause) ---------- */
function initTimers() {
  if (!state.solveTimer) {
    state.solveTimer = window.AppCommon.createActiveTimer({
      onChange: ({ sec }) => {
        state.solveSec = sec;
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
        if (state.currentLogId) {
          window.AppCommon.updateStudyReviewSec(state.currentLogId, sec, Boolean(isRollback));
        }
      },
      autosaveSec: 5,
    });
  }
}

function stopAllTimers() {
  if (state.solveTimer) state.solveSec = state.solveTimer.stop();
  if (state.reviewTimer) state.reviewSec = state.reviewTimer.stop();
  el.idlePauseBanner.classList.add("hidden");
  el.quizTimerPill.classList.remove("is-paused");
}

function renderTimerUI() {
  const isSolveRunning = state.phase === "quiz" && !state.answered && state.solveTimer && state.solveTimer.isRunning();
  const isReviewRunning = state.phase === "quiz" && state.answered && state.reviewTimer && state.reviewTimer.isRunning();
  const isPaused = (isSolveRunning && state.solveTimer.isPaused()) || (isReviewRunning && state.reviewTimer.isPaused());

  el.idlePauseBanner.classList.toggle("hidden", !isPaused);
  el.quizTimerPill.classList.toggle("is-paused", isPaused);

  if (isPaused) {
    el.quizTimerPill.classList.remove("is-reviewing");
    if (state.answered) {
      el.quizTimerPill.textContent =
        `⏸ 停止中 解答${window.AppCommon.formatDuration(state.solveSec)}＋確認${window.AppCommon.formatDuration(state.reviewSec)}`;
    } else {
      el.quizTimerPill.textContent =
        `⏸ 停止中 ${window.AppCommon.formatDuration(state.solveSec)}`;
    }
    return;
  }

  if (!state.answered) {
    el.quizTimerPill.classList.remove("is-reviewing");
    el.quizTimerPill.textContent = `⏱ ${window.AppCommon.formatDuration(state.solveSec)}`;
  } else if (!state.currentLogId) {
    el.quizTimerPill.classList.remove("is-reviewing");
    el.quizTimerPill.textContent = "記録対象外（確認のみ）";
  } else {
    el.quizTimerPill.classList.add("is-reviewing");
    el.quizTimerPill.textContent =
      `⏱ 解答 ${window.AppCommon.formatDuration(state.solveSec)} ＋ 確認中 ${window.AppCommon.formatDuration(state.reviewSec)}`;
  }
}

function startSolvePhaseTimer() {
  initTimers();
  stopAllTimers();
  state.solveSec = 0;
  state.reviewSec = 0;
  state.solveTimer.start(true);
  renderTimerUI();
}

function startReviewPhaseTimer() {
  initTimers();
  state.reviewSec = 0;
  state.reviewTimer.start(true);
  renderTimerUI();
}

function finalizeCurrentReviewIfPending() {
  if (state.phase === "quiz" && state.answered && state.currentLogId && state.reviewTimer && state.reviewTimer.isRunning()) {
    state.reviewSec = state.reviewTimer.stop();
    window.AppCommon.finishStudyReview(state.currentLogId, state.reviewSec);
    state.currentLogId = null;
  }
}

/* ---------- Navigation Guard ---------- */
function isSolvingNow() {
  return state.phase === "quiz" && !state.answered;
}

function confirmLeaveWhileSolving() {
  if (!isSolvingNow()) return true;
  if (state.solveTimer) state.solveTimer.suspendForDialog();
  const ok = confirm("解答中ですが、戻ってもよろしいですか？\n（現在の問題の入力内容と経過時間は破棄されます）");
  if (!ok && state.solveTimer) {
    state.solveTimer.resumeFromDialog(true);
  }
  return ok;
}

function showScreen(phase) {
  state.phase = phase;
  el.setupScreen.classList.toggle("hidden", phase !== "setup");
  el.prepScreen.classList.toggle("hidden", phase !== "prep");
  el.quizScreen.classList.toggle("hidden", phase !== "quiz");
  el.summaryScreen.classList.toggle("hidden", phase !== "summary");
  el.headerBackSetupBtn.classList.toggle("hidden", phase === "setup");
  if (phase !== "quiz") el.idlePauseBanner.classList.add("hidden");
  window.scrollTo(0, 0);
}

/* ---------- Setup Screen Rendering ---------- */
function getUniqueChapters() {
  const map = new Map();
  state.templates.forEach((t) => {
    if (!map.has(t.chapter_no)) {
      map.set(t.chapter_no, { no: t.chapter_no, name: t.chapter_name, count: 0 });
    }
    map.get(t.chapter_no).count += 1;
  });
  return Array.from(map.values()).sort((a, b) => a.no - b.no);
}

function refreshSetupHeaderStats() {
  const analytics = window.AppCommon.getKeieiAnalytics(state.questions.length, state.templates.length);
  el.keieiAttemptsSummary.textContent = analytics.totalAttempts;
  el.keieiCoverageSummary.textContent =
    `${analytics.uniqueQuestions} / ${analytics.totalQuestions}問（${analytics.questionCoverageRate.toFixed(1)}%）`;
  el.keieiTemplateSummary.textContent =
    `${analytics.uniqueTemplates} / ${analytics.totalTemplates}テーマ（${analytics.templateCoverageRate.toFixed(1)}%）`;
}

function renderChapterFilterChips() {
  const chapters = getUniqueChapters();
  el.chapterFilterChips.innerHTML = "";

  const makeChip = (val, text) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `filter-chip ${String(state.activeChapterFilter) === String(val) ? "active" : ""}`;
    btn.textContent = text;
    btn.addEventListener("click", () => {
      state.activeChapterFilter = val;
      renderChapterFilterChips();
      renderTemplateList();
    });
    return btn;
  };

  el.chapterFilterChips.appendChild(makeChip("all", `すべて (${state.templates.length})`));
  chapters.forEach((ch) => {
    el.chapterFilterChips.appendChild(makeChip(ch.no, `${ch.name} (${ch.count})`));
  });
}

function updateSelectionBar() {
  const n = state.selectedQids.size;
  el.selectedCountLabel.textContent = n > 0 ? `選択中：${n}問（連続演習可能）` : "チェックで複数選択して連続演習できます";
  el.clearSelectionBtn.disabled = n === 0;
  el.startSelectedBtn.disabled = n === 0;
  el.startSelectedBtn.textContent = n > 0 ? `選択した${n}問を連続演習する →` : "選択した問題を連続演習する";
}

function renderTemplateList() {
  const logs = window.AppCommon.getStudyLogs().filter((l) => l.subdomain === "keiei");
  const templateCountMap = new Map();
  logs.forEach((l) => {
    if (l.templateId) templateCountMap.set(l.templateId, (templateCountMap.get(l.templateId) || 0) + 1);
  });

  const filtered = state.templates.filter(
    (t) => state.activeChapterFilter === "all" || String(t.chapter_no) === String(state.activeChapterFilter)
  );

  el.keieiTemplateList.innerHTML = "";
  filtered.forEach((t) => {
    const isChecked = state.selectedQids.has(t.qid);
    const solvedCount = templateCountMap.get(t.qid) || 0;
    const item = document.createElement("div");
    item.className = `keiei-item ${isChecked ? "is-selected" : ""}`;

    const badgeHtml =
      solvedCount > 0
        ? `<span class="badge badge-green">回答済 ${solvedCount}回</span>`
        : `<span class="badge badge-gray">未回答</span>`;

    item.innerHTML = `
      <label class="keiei-item-left">
        <input type="checkbox" class="keiei-checkbox" ${isChecked ? "checked" : ""} />
        <div class="keiei-item-body">
          <div class="keiei-item-meta">
            <span class="badge badge-navy">${escapeHtml(t.chapter_name)}</span>
            <span class="badge badge-sky">${escapeHtml(t.qid)}</span>
            ${badgeHtml}
          </div>
          <span class="keiei-item-title">${escapeHtml(t.label)}</span>
        </div>
      </label>
      <div class="keiei-item-right">
        <button type="button" class="btn btn-primary btn-sm single-start-btn">この1問を解く</button>
      </div>
    `;

    const chk = item.querySelector(".keiei-checkbox");
    chk.addEventListener("change", () => {
      if (chk.checked) state.selectedQids.add(t.qid);
      else state.selectedQids.delete(t.qid);
      item.classList.toggle("is-selected", chk.checked);
      updateSelectionBar();
    });

    item.querySelector(".single-start-btn").addEventListener("click", () => {
      prepareTurnFromQids([t.qid], { type: "list", qids: [t.qid] });
    });

    el.keieiTemplateList.appendChild(item);
  });

  updateSelectionBar();
}

/* ---------- Random Panel ---------- */
function renderRandomChapterGrid() {
  const chapters = getUniqueChapters();
  el.randomChapterGrid.innerHTML = "";
  chapters.forEach((ch) => {
    const lbl = document.createElement("label");
    lbl.className = "chapter-check-tile";
    const checked = state.randomChapters.has(ch.no);
    lbl.innerHTML = `
      <input type="checkbox" value="${ch.no}" ${checked ? "checked" : ""} />
      <span>${escapeHtml(ch.name)}（${ch.count}問）</span>
    `;
    const inp = lbl.querySelector("input");
    inp.addEventListener("change", () => {
      if (inp.checked) state.randomChapters.add(ch.no);
      else state.randomChapters.delete(ch.no);
      updateRandomAvailability();
    });
    el.randomChapterGrid.appendChild(lbl);
  });
  updateRandomAvailability();
}

function getMatchingTemplatesForRandom() {
  return state.templates.filter((t) => state.randomChapters.has(t.chapter_no));
}

function parseStrictPositiveInt(raw) {
  const s = String(raw || "").trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function updateRandomAvailability() {
  const matched = getMatchingTemplatesForRandom();
  const avail = matched.length;
  const req = parseStrictPositiveInt(el.randomCountInput.value);

  el.randomAvailableBox.textContent =
    avail > 0
      ? `選択範囲の該当設問数：${avail} 問（出題企業はスタート前に4社から完全ランダムで1社固定されます）`
      : "1つ以上の章を選択してください。";

  if (avail === 0) {
    el.randomWarnBox.classList.add("hidden");
    el.startRandomBtn.disabled = true;
    return;
  }

  if (req === null) {
    el.randomWarnText.textContent = "出題数は1以上の半角整数を入力してください。";
    el.randomUseMaxBtn.classList.add("hidden");
    el.randomWarnBox.classList.remove("hidden");
    el.startRandomBtn.disabled = true;
    return;
  }

  if (req > avail) {
    el.randomWarnText.textContent = `該当する問題が ${avail} 問しかありません。出題数を ${avail} 問以下に減らすか、章の選択を広げてください。`;
    el.randomUseMaxBtn.textContent = `該当する ${avail} 問すべてで準備する`;
    el.randomUseMaxBtn.classList.remove("hidden");
    el.randomWarnBox.classList.remove("hidden");
    el.startRandomBtn.disabled = true;
    return;
  }

  el.randomWarnBox.classList.add("hidden");
  el.startRandomBtn.disabled = false;
}

/* ---------- Prepare Turn ---------- */
function pickCompany(pool, excludeCompanyId = null) {
  if (excludeCompanyId && pool.length > 1) {
    const filtered = pool.filter((c) => c.id !== excludeCompanyId);
    if (filtered.length > 0) {
      return filtered[Math.floor(Math.random() * filtered.length)];
    }
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

function prepareTurnFromQids(qids, config, excludeCompanyId = null) {
  if (!qids || !qids.length) return;
  const eligibleCompanies = state.companies.filter((comp) =>
    qids.every((qid) => state.questionMap.has(`${comp.id}_${qid}`))
  );
  if (eligibleCompanies.length === 0) {
    alert("選択された問題の組み合わせに対応する企業データが見つかりませんでした。");
    return;
  }
  const chosenCompany = pickCompany(eligibleCompanies, excludeCompanyId);
  const queue = qids.map((qid) => state.questionMap.get(`${chosenCompany.id}_${qid}`));
  openPrepScreen(chosenCompany, queue, config);
}

function prepareTurnRandom(countOverride = null, excludeCompanyId = null) {
  const chapters = Array.from(state.randomChapters);
  if (!chapters.length) return;
  const parsed = parseStrictPositiveInt(el.randomCountInput.value);
  const reqCount = countOverride || parsed;
  if (!reqCount) return;

  const candidatesWithEnough = state.companies.filter((comp) => {
    const cnt = state.questions.filter(
      (q) => q.company_id === comp.id && state.randomChapters.has(q.chapter_no)
    ).length;
    return cnt >= reqCount;
  });

  const poolCompanies =
    candidatesWithEnough.length > 0
      ? candidatesWithEnough
      : state.companies.filter((comp) =>
          state.questions.some((q) => q.company_id === comp.id && state.randomChapters.has(q.chapter_no))
        );

  if (!poolCompanies.length) {
    alert("該当する問題がありません。");
    return;
  }

  const chosenCompany = pickCompany(poolCompanies, excludeCompanyId);
  const companyQuestions = state.questions.filter(
    (q) => q.company_id === chosenCompany.id && state.randomChapters.has(q.chapter_no)
  );
  const queue = shuffle(companyQuestions).slice(0, Math.min(reqCount, companyQuestions.length));
  openPrepScreen(chosenCompany, queue, { type: "random", chapters, count: reqCount });
}

function openPrepScreen(company, queue, config) {
  state.turnCompany = company;
  state.turnQueue = queue;
  state.turnIdx = 0;
  state.turnRecords = [];
  state.lastConfig = config;

  el.prepCodeBadge.textContent = `コード：${company.code}`;
  el.prepCompanyName.textContent = `「${company.name}」`;
  el.prepCompanyPeriod.textContent = `（${company.period}）`;
  el.prepCountBadge.textContent = `出題数：${queue.length}問`;

  const chNames = Array.from(new Set(queue.map((q) => q.chapter_name)));
  el.prepChaptersBadge.textContent = `対象：${chNames.join("・")}`;

  showScreen("prep");
}

/* ---------- Quiz Execution ---------- */
function renderCurrentQuestion() {
  const q = state.turnQueue[state.turnIdx];
  if (!q) {
    openSummaryScreen();
    return;
  }

  state.answered = false;
  state.currentLogId = null;

  el.quizCompanyLabel.textContent = `${state.turnCompany.name}（${state.turnCompany.code}）`;
  el.quizProgressBadge.textContent = `${state.turnIdx + 1} / ${state.turnQueue.length} 問目`;
  el.quizChapterBadge.textContent = q.chapter_name;
  el.quizQidBadge.textContent = q.qid;
  el.quizQuestionText.textContent = q.question;

  el.quizAnswerInput.value = "";
  el.quizAnswerInput.disabled = false;
  el.quizSignBtn.disabled = false;
  el.quizUnitLabel.textContent = q.unit || "";
  el.quizUnitLabel.classList.toggle("hidden", !q.unit);

  el.submitAnswerBtn.disabled = false;
  el.submitAnswerBtn.textContent = "解答を見る（回答を送信）";
  el.revealCard.classList.add("hidden");

  showScreen("quiz");
  startSolvePhaseTimer();
  if (window.innerWidth > 768) {
    el.quizAnswerInput.focus();
  }
}

function submitCurrentAnswer() {
  if (state.answered) return;
  const q = state.turnQueue[state.turnIdx];
  let rawVal = window.AppCommon.formatDecimalInput(el.quizAnswerInput.value);
  if (rawVal === "-" || rawVal === "." || rawVal === "-.") rawVal = "";
  el.quizAnswerInput.value = rawVal;

  const isUnfilled = rawVal === "";
  if (isUnfilled) {
    if (state.solveTimer) state.solveTimer.suspendForDialog();
    const ok = confirm("解答欄が未入力ですが、このまま解答と途中式を表示しますか？\n（※未入力のため学習記録・回答数にはカウントされません）");
    if (!ok) {
      if (state.solveTimer) state.solveTimer.resumeFromDialog(true);
      return;
    }
  }

  if (state.solveTimer) {
    state.solveSec = state.solveTimer.stop();
  }
  state.answered = true;
  el.quizAnswerInput.disabled = true;
  el.quizSignBtn.disabled = true;
  el.submitAnswerBtn.disabled = true;
  el.submitAnswerBtn.textContent = isUnfilled
    ? "解答を表示済み（未入力のため記録対象外）"
    : "回答送信済み（下で解答と途中式を確認）";

  // 方針②-2：未入力送信は記録から除外する（recordKeieiAnswerがnullを返す）
  const logId = isUnfilled
    ? null
    : window.AppCommon.recordKeieiAnswer({
        uid: q.uid,
        qid: q.qid,
        companyId: q.company_id,
        companyName: q.company_name,
        chapterNo: q.chapter_no,
        chapterName: q.chapter_name,
        label: q.label,
        solveSec: state.solveSec,
        userAnswer: rawVal,
      });
  state.currentLogId = logId;

  const unitSuffix = q.unit ? ` ${q.unit}` : "";
  el.revealUserVal.textContent = !isUnfilled
    ? `${window.AppCommon.formatDecimalDisplay(rawVal)}${unitSuffix}`
    : "（未入力・記録対象外）";
  el.revealModelVal.textContent = `${window.AppCommon.formatNumber(q.answer)}${unitSuffix}`;
  el.revealFormulaText.textContent = q.formula || "（途中式データなし）";

  el.revealConfirmNote.textContent = logId
    ? "※解答と途中式の確認時間も累積学習時間として計測しています（30秒以上無操作で一時停止）。確認が終わったら下のボタンを押してください。"
    : "※未入力のため今回の問題は学習記録・累積時間にはカウントされません。確認が終わったら下のボタンを押してください。";

  const isLast = state.turnIdx >= state.turnQueue.length - 1;
  el.confirmReviewBtn.textContent = isLast
    ? "✅ 解答・途中式を確認し終わった（演習を終了）"
    : `✅ 解答・途中式を確認し終わった → 次の問題へ（${state.turnIdx + 2} / ${state.turnQueue.length}問目）`;

  el.confirmReviewBtn.disabled = false;
  el.revealCard.classList.remove("hidden");
  if (logId) {
    startReviewPhaseTimer();
  } else {
    state.reviewSec = 0;
    renderTimerUI();
  }
  el.revealCard.scrollIntoView({ behavior: "smooth", block: "start" });
}

function confirmReviewAndProceed() {
  if (!state.answered || el.confirmReviewBtn.disabled) return;
  el.confirmReviewBtn.disabled = true;
  const q = state.turnQueue[state.turnIdx];
  const userAns = el.quizAnswerInput.value;
  const recorded = Boolean(state.currentLogId);

  if (state.reviewTimer && state.reviewTimer.isRunning()) {
    state.reviewSec = state.reviewTimer.stop();
  } else {
    state.reviewSec = 0;
  }
  state.answered = false;

  if (state.currentLogId) {
    window.AppCommon.finishStudyReview(state.currentLogId, state.reviewSec);
    state.currentLogId = null;
  }

  state.turnRecords.push({
    qid: q.qid,
    chapterName: q.chapter_name,
    label: q.label,
    unit: q.unit,
    userAnswer: userAns,
    modelAnswer: q.answer,
    recorded,
    solveSec: recorded ? state.solveSec : 0,
    reviewSec: recorded ? state.reviewSec : 0,
    totalSec: recorded ? state.solveSec + state.reviewSec : 0,
  });

  if (state.turnIdx + 1 < state.turnQueue.length) {
    state.turnIdx += 1;
    renderCurrentQuestion();
  } else {
    openSummaryScreen();
  }
}

function openSummaryScreen() {
  stopAllTimers();
  const recordedList = state.turnRecords.filter((r) => r.recorded);
  const totalSolve = recordedList.reduce((a, r) => a + r.solveSec, 0);
  const totalReview = recordedList.reduce((a, r) => a + r.reviewSec, 0);
  const totalStudy = totalSolve + totalReview;

  el.summaryCompanyTitle.textContent = `${state.turnCompany.name}（${state.turnCompany.code}／${state.turnCompany.period}）`;
  el.summaryStatCount.textContent =
    recordedList.length === state.turnRecords.length
      ? `${recordedList.length} 問`
      : `${recordedList.length} / ${state.turnRecords.length} 問（記録）`;
  el.summaryStatSolve.textContent = window.AppCommon.formatDuration(totalSolve);
  el.summaryStatReview.textContent = window.AppCommon.formatDuration(totalReview);
  el.summaryStatTotal.textContent = window.AppCommon.formatDuration(totalStudy);

  window.AppCommon.setOzawaAvatar(el.summaryMentorAvatar, recordedList.length > 0 ? "laugh" : "default");
  el.summaryMentorText.textContent =
    recordedList.length > 0
      ? `お疲れさま！${state.turnCompany.name}の有価証券報告書を使って ${recordedList.length}問（学習時間 ${window.AppCommon.formatDuration(totalStudy)}）しっかり取り組めたね。数字の背景にある企業の特徴も意識してみるとさらに理解が深まるよ！`
      : `確認お疲れさま！今回は未入力での確認だったから、次はぜひ電卓で手を動かして計算してみよう！`;

  el.summaryLogList.innerHTML = state.turnRecords
    .map((r, i) => {
      const unitSuf = r.unit ? ` ${r.unit}` : "";
      const uStr = r.userAnswer
        ? `${escapeHtml(window.AppCommon.formatDecimalDisplay(r.userAnswer))}${escapeHtml(unitSuf)}`
        : "未入力（記録対象外）";
      const mStr = `${window.AppCommon.formatNumber(r.modelAnswer)}${escapeHtml(unitSuf)}`;
      const timeStr = r.recorded ? `⏱ ${window.AppCommon.formatDuration(r.totalSec)}` : "記録なし";
      return `
        <div class="summary-log-item">
          <div>
            <span class="badge badge-sky">${escapeHtml(r.chapterName)}</span>
            <strong>${i + 1}. ${escapeHtml(r.label)}</strong>
          </div>
          <div style="font-variant-numeric: tabular-nums; color: var(--muted);">
            あなた：<strong>${uStr}</strong> ／ 模範：<strong>${mStr}</strong> ／ ${timeStr}
          </div>
        </div>
      `;
    })
    .join("");

  showScreen("summary");
}

function returnToSetup() {
  if (!confirmLeaveWhileSolving()) return;
  finalizeCurrentReviewIfPending();
  stopAllTimers();
  refreshSetupHeaderStats();
  renderTemplateList();
  showScreen("setup");
}

/* ---------- Events ---------- */
el.tabListBtn.addEventListener("click", () => {
  state.setupMode = "list";
  el.tabListBtn.classList.add("active");
  el.tabRandomBtn.classList.remove("active");
  el.tabListBtn.setAttribute("aria-selected", "true");
  el.tabRandomBtn.setAttribute("aria-selected", "false");
  el.listPanel.classList.remove("hidden");
  el.randomPanel.classList.add("hidden");
});

el.tabRandomBtn.addEventListener("click", () => {
  state.setupMode = "random";
  el.tabRandomBtn.classList.add("active");
  el.tabListBtn.classList.remove("active");
  el.tabRandomBtn.setAttribute("aria-selected", "true");
  el.tabListBtn.setAttribute("aria-selected", "false");
  el.randomPanel.classList.remove("hidden");
  el.listPanel.classList.add("hidden");
  updateRandomAvailability();
});

el.clearSelectionBtn.addEventListener("click", () => {
  state.selectedQids.clear();
  renderTemplateList();
});

el.startSelectedBtn.addEventListener("click", () => {
  const ordered = state.templates
    .filter((t) => state.selectedQids.has(t.qid))
    .map((t) => t.qid);
  prepareTurnFromQids(ordered, { type: "list", qids: ordered });
});

el.randomSelectAllBtn.addEventListener("click", () => {
  getUniqueChapters().forEach((ch) => state.randomChapters.add(ch.no));
  renderRandomChapterGrid();
});

el.randomDeselectAllBtn.addEventListener("click", () => {
  state.randomChapters.clear();
  renderRandomChapterGrid();
});

document.querySelectorAll("[data-preset-count]").forEach((btn) => {
  btn.addEventListener("click", () => {
    el.randomCountInput.value = btn.dataset.presetCount;
    updateRandomAvailability();
  });
});

el.randomCountInput.addEventListener("input", updateRandomAvailability);
el.randomUseMaxBtn.addEventListener("click", () => {
  const avail = getMatchingTemplatesForRandom().length;
  el.randomCountInput.value = avail;
  updateRandomAvailability();
  prepareTurnRandom(avail);
});
el.startRandomBtn.addEventListener("click", () => prepareTurnRandom());

el.prepStartBtn.addEventListener("click", renderCurrentQuestion);
el.prepBackBtn.addEventListener("click", returnToSetup);

el.quizSignBtn.addEventListener("click", () => {
  if (state.answered) return;
  window.AppCommon.toggleDecimalSign(el.quizAnswerInput);
});

let lastKeieiCompEndAt = 0;
el.quizAnswerInput.addEventListener("input", (e) => {
  if (e.isComposing) return;
  window.AppCommon.applyDecimalFormatWithCaret(el.quizAnswerInput);
});
el.quizAnswerInput.addEventListener("compositionend", () => {
  lastKeieiCompEndAt = Date.now();
  window.AppCommon.applyDecimalFormatWithCaret(el.quizAnswerInput);
});
el.quizAnswerInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !window.AppCommon.isImeEnterEvent(e, lastKeieiCompEndAt) && !state.answered) {
    e.preventDefault();
    submitCurrentAnswer();
  }
});

el.submitAnswerBtn.addEventListener("click", submitCurrentAnswer);
el.confirmReviewBtn.addEventListener("click", confirmReviewAndProceed);

el.summaryRetrySameBtn.addEventListener("click", () => {
  if (!state.lastConfig) {
    returnToSetup();
    return;
  }
  const prevCompId = state.turnCompany ? state.turnCompany.id : null;
  if (state.lastConfig.type === "list") {
    prepareTurnFromQids(state.lastConfig.qids, state.lastConfig, prevCompId);
  } else {
    state.randomChapters = new Set(state.lastConfig.chapters);
    el.randomCountInput.value = String(state.lastConfig.count);
    renderRandomChapterGrid();
    prepareTurnRandom(state.lastConfig.count, prevCompId);
  }
});
el.summaryBackSetupBtn.addEventListener("click", returnToSetup);

el.headerBackSetupBtn.addEventListener("click", returnToSetup);
function navigateHome(e) {
  if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)) return;
  if (e) e.preventDefault();
  if (!confirmLeaveWhileSolving()) return;
  finalizeCurrentReviewIfPending();
  stopAllTimers();
  state.bypassUnloadWarning = true;
  window.location.href = "index.html";
}
el.headerBrandLink.addEventListener("click", navigateHome);
el.headerHomeBtn.addEventListener("click", navigateHome);

el.resumeTimerBtn.addEventListener("click", () => {
  if (state.solveTimer && state.solveTimer.isRunning()) state.solveTimer.resume();
  if (state.reviewTimer && state.reviewTimer.isRunning()) state.reviewTimer.resume();
});

window.addEventListener("pagehide", () => {
  if (state.phase === "quiz" && state.answered && state.currentLogId && state.reviewTimer) {
    window.AppCommon.updateStudyReviewSec(state.currentLogId, state.reviewTimer.getEffectiveSeconds());
  }
});

window.addEventListener("beforeunload", (e) => {
  if (state.phase === "quiz" && state.answered && state.currentLogId && state.reviewTimer) {
    window.AppCommon.updateStudyReviewSec(state.currentLogId, state.reviewTimer.getEffectiveSeconds());
  }
  if (isSolvingNow() && !state.bypassUnloadWarning) {
    e.preventDefault();
    e.returnValue = "";
  }
});

async function init() {
  try {
    const res = await fetch("./data/keiei_data.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.companies = data.companies || [];
    state.templates = data.templates || [];
    state.questions = data.questions || [];
    state.questions.forEach((q) => state.questionMap.set(q.uid, q));

    getUniqueChapters().forEach((ch) => state.randomChapters.add(ch.no));
    refreshSetupHeaderStats();
    renderChapterFilterChips();
    renderTemplateList();
    renderRandomChapterGrid();
    showScreen("setup");
  } catch (err) {
    el.keieiTemplateList.innerHTML = `
      <div class="card">
        <strong>経営分析データの読み込みに失敗しました。</strong><br>
        ローカルで確認する場合は <code>python -m http.server 8000</code> 経由で開いてください。
      </div>
    `;
    console.error(err);
  }
}

window.addEventListener("pageshow", (e) => {
  if (e.persisted && state.phase === "setup" && state.templates.length > 0) {
    refreshSetupHeaderStats();
    renderTemplateList();
  }
});

window.addEventListener("storage", () => {
  if (state.phase === "setup" && state.templates.length > 0) {
    refreshSetupHeaderStats();
    renderTemplateList();
  }
});

init();
