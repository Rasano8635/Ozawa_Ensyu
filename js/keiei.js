/**
 * 経営分析演習ロジック (v7)
 * - モード1：問題一覧から選択（1問すぐ開始／複数チェックで連続演習）
 * - モード2：章・全体からランダム出題（1問／問題数指定で連続演習）
 * - 企業は完全ランダム決定（連続演習のターン中は1社に固定）
 * - 解答前に必ず「対象企業の有価証券報告書を準備してください」画面を表示
 * - 正誤判定は表示せず、「あなたの解答」「模範解答」「途中式」を並べて表示
 * - 2フェーズタイマー：解答時間（開始→解答送信）＋解説確認時間（解答送信→確認完了ボタン）
 */

const state = {
  companies: [],
  templates: [],
  questions: [],
  questionMap: new Map(), // `${company_id}_${qid}` -> question obj

  setupMode: "list", // "list" | "random"
  activeChapterFilter: "all",
  selectedQids: new Set(),
  randomChapters: new Set(),
  lastConfig: null,

  // Active Turn State
  phase: "setup", // "setup" | "prep" | "quiz" | "summary"
  turnCompany: null,
  turnQueue: [], // array of question objects
  turnIdx: 0,
  turnRecords: [], // summary per turn

  // Per-question timer state
  answered: false,
  currentLogId: null,
  solveStartedAt: null,
  solveSec: 0,
  reviewStartedAt: null,
  reviewSec: 0,
  timerIntervalId: null,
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

  // Prep screen
  prepCodeBadge: document.getElementById("prep-code-badge"),
  prepCompanyName: document.getElementById("prep-company-name"),
  prepCompanyPeriod: document.getElementById("prep-company-period"),
  prepCountBadge: document.getElementById("prep-count-badge"),
  prepChaptersBadge: document.getElementById("prep-chapters-badge"),
  prepStartBtn: document.getElementById("prep-start-btn"),
  prepBackBtn: document.getElementById("prep-back-btn"),

  // Quiz screen
  quizCompanyLabel: document.getElementById("quiz-company-label"),
  quizProgressBadge: document.getElementById("quiz-progress-badge"),
  quizTimerPill: document.getElementById("quiz-timer-pill"),
  quizChapterBadge: document.getElementById("quiz-chapter-badge"),
  quizQidBadge: document.getElementById("quiz-qid-badge"),
  quizQuestionText: document.getElementById("quiz-question-text"),
  quizAnswerInput: document.getElementById("quiz-answer-input"),
  quizUnitLabel: document.getElementById("quiz-unit-label"),
  submitAnswerBtn: document.getElementById("submit-answer-btn"),

  revealCard: document.getElementById("reveal-card"),
  revealUserVal: document.getElementById("reveal-user-val"),
  revealModelVal: document.getElementById("reveal-model-val"),
  revealFormulaText: document.getElementById("reveal-formula-text"),
  confirmReviewBtn: document.getElementById("confirm-review-btn"),

  // Summary screen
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

/* ---------- Timer Management ---------- */
function stopTimer() {
  if (state.timerIntervalId !== null) {
    clearInterval(state.timerIntervalId);
    state.timerIntervalId = null;
  }
}

function renderTimer() {
  if (!state.answered) {
    el.quizTimerPill.classList.remove("is-reviewing");
    el.quizTimerPill.textContent = `⏱ ${window.AppCommon.formatDuration(state.solveSec)}`;
  } else {
    el.quizTimerPill.classList.add("is-reviewing");
    el.quizTimerPill.textContent =
      `⏱ 解答 ${window.AppCommon.formatDuration(state.solveSec)} ＋ 確認中 ${window.AppCommon.formatDuration(state.reviewSec)}`;
  }
}

function startSolvePhaseTimer() {
  stopTimer();
  state.solveStartedAt = Date.now();
  state.solveSec = 0;
  state.reviewStartedAt = null;
  state.reviewSec = 0;
  renderTimer();
  state.timerIntervalId = setInterval(() => {
    if (!state.solveStartedAt) return;
    state.solveSec = Math.floor((Date.now() - state.solveStartedAt) / 1000);
    renderTimer();
  }, 500);
}

function startReviewPhaseTimer() {
  if (state.solveStartedAt !== null) {
    state.solveSec = Math.floor((Date.now() - state.solveStartedAt) / 1000);
  }
  stopTimer();
  state.solveStartedAt = null;
  state.reviewStartedAt = Date.now();
  state.reviewSec = 0;
  renderTimer();
  state.timerIntervalId = setInterval(() => {
    if (!state.reviewStartedAt) return;
    state.reviewSec = Math.floor((Date.now() - state.reviewStartedAt) / 1000);
    renderTimer();
  }, 500);
}

function finalizeCurrentReviewIfPending() {
  if (state.phase === "quiz" && state.answered && state.currentLogId && state.reviewStartedAt !== null) {
    state.reviewSec = Math.floor((Date.now() - state.reviewStartedAt) / 1000);
    stopTimer();
    state.reviewStartedAt = null;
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
  return confirm("解答中ですが、戻ってもよろしいですか？\n（現在の問題の入力内容と経過時間は破棄されます）");
}

function showScreen(phase) {
  state.phase = phase;
  el.setupScreen.classList.toggle("hidden", phase !== "setup");
  el.prepScreen.classList.toggle("hidden", phase !== "prep");
  el.quizScreen.classList.toggle("hidden", phase !== "quiz");
  el.summaryScreen.classList.toggle("hidden", phase !== "summary");
  el.headerBackSetupBtn.classList.toggle("hidden", phase === "setup");
  window.scrollTo({ top: 0, behavior: "instant" });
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

function updateRandomAvailability() {
  const matched = getMatchingTemplatesForRandom();
  const avail = matched.length;
  const req = parseInt(el.randomCountInput.value, 10) || 0;

  el.randomAvailableBox.textContent =
    avail > 0
      ? `選択範囲の該当設問数：${avail} 問（出題企業はスタート前に4社から完全ランダムで1社固定されます）`
      : "1つ以上の章を選択してください。";

  if (avail === 0) {
    el.randomWarnBox.classList.add("hidden");
    el.startRandomBtn.disabled = true;
    return;
  }

  if (req <= 0) {
    el.randomWarnText.textContent = "出題数は1以上の整数を入力してください。";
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

/* ---------- Prepare Turn (Fix 1 Random Company + Show 準備画面) ---------- */
function prepareTurnFromQids(qids, config) {
  if (!qids || !qids.length) return;
  // 選択された全問題を持つ企業の中から完全ランダムに1社を選ぶ（例：14章が含まれる場合は対応する3社から抽選）
  const eligibleCompanies = state.companies.filter((comp) =>
    qids.every((qid) => state.questionMap.has(`${comp.id}_${qid}`))
  );
  if (eligibleCompanies.length === 0) {
    alert("選択された問題の組み合わせに対応する企業データが見つかりませんでした。");
    return;
  }

  const chosenCompany = eligibleCompanies[Math.floor(Math.random() * eligibleCompanies.length)];
  const queue = qids.map((qid) => state.questionMap.get(`${chosenCompany.id}_${qid}`));
  openPrepScreen(chosenCompany, queue, config);
}

function prepareTurnRandom(countOverride = null) {
  const chapters = Array.from(state.randomChapters);
  if (!chapters.length) return;
  const reqCount = countOverride || parseInt(el.randomCountInput.value, 10) || 1;

  // 指定章の問題を1問以上持つ企業から完全ランダムに1社選ぶ（要求問題数を満たせる企業を優先）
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

  const chosenCompany = poolCompanies[Math.floor(Math.random() * poolCompanies.length)];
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
  el.quizUnitLabel.textContent = q.unit || "";
  el.quizUnitLabel.classList.toggle("hidden", !q.unit);

  el.submitAnswerBtn.disabled = false;
  el.submitAnswerBtn.textContent = "解答を見る（回答を送信）";
  el.revealCard.classList.add("hidden");

  showScreen("quiz");
  startSolvePhaseTimer();
  el.quizAnswerInput.focus();
}

function submitCurrentAnswer() {
  if (state.answered) return;
  const q = state.turnQueue[state.turnIdx];
  const rawVal = window.AppCommon.formatDecimalInput(el.quizAnswerInput.value);
  el.quizAnswerInput.value = rawVal;

  if (rawVal === "") {
    const ok = confirm("解答欄が未入力ですが、このまま解答と途中式を表示しますか？\n（回答送信として1問カウントされます）");
    if (!ok) return;
  }

  // Stop solve timer & capture solveSec
  if (state.solveStartedAt !== null) {
    state.solveSec = Math.floor((Date.now() - state.solveStartedAt) / 1000);
  }
  state.answered = true;
  el.quizAnswerInput.disabled = true;
  el.submitAnswerBtn.disabled = true;
  el.submitAnswerBtn.textContent = "回答送信済み（下で解答と途中式を確認）";

  // Record attempt (+1 count on answer submission!)
  const logId = window.AppCommon.recordKeieiAnswer({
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

  // 正誤は一切表示せず、回答者の解答・模範解答・途中式を並べて表示
  const unitSuffix = q.unit ? ` ${q.unit}` : "";
  el.revealUserVal.textContent = rawVal !== "" ? `${rawVal}${unitSuffix}` : "（未入力）";
  el.revealModelVal.textContent = `${window.AppCommon.formatNumber(q.answer)}${unitSuffix}`;
  el.revealFormulaText.textContent = q.formula || "（途中式データなし）";

  const isLast = state.turnIdx >= state.turnQueue.length - 1;
  el.confirmReviewBtn.textContent = isLast
    ? "✅ 解答・途中式を確認し終わった（演習を終了）"
    : `✅ 解答・途中式を確認し終わった → 次の問題へ（${state.turnIdx + 2} / ${state.turnQueue.length}問目）`;

  el.revealCard.classList.remove("hidden");
  startReviewPhaseTimer();
  el.revealCard.scrollIntoView({ behavior: "smooth", block: "start" });
}

function confirmReviewAndProceed() {
  if (!state.answered) return;
  const q = state.turnQueue[state.turnIdx];
  const userAns = el.quizAnswerInput.value;

  if (state.reviewStartedAt !== null) {
    state.reviewSec = Math.floor((Date.now() - state.reviewStartedAt) / 1000);
  }
  stopTimer();
  state.reviewStartedAt = null;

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
    solveSec: state.solveSec,
    reviewSec: state.reviewSec,
    totalSec: state.solveSec + state.reviewSec,
  });

  if (state.turnIdx + 1 < state.turnQueue.length) {
    state.turnIdx += 1;
    renderCurrentQuestion();
  } else {
    openSummaryScreen();
  }
}

function openSummaryScreen() {
  stopTimer();
  const totalSolve = state.turnRecords.reduce((a, r) => a + r.solveSec, 0);
  const totalReview = state.turnRecords.reduce((a, r) => a + r.reviewSec, 0);
  const totalStudy = totalSolve + totalReview;

  el.summaryCompanyTitle.textContent = `${state.turnCompany.name}（${state.turnCompany.code}／${state.turnCompany.period}）`;
  el.summaryStatCount.textContent = `${state.turnRecords.length} 問`;
  el.summaryStatSolve.textContent = window.AppCommon.formatDuration(totalSolve);
  el.summaryStatReview.textContent = window.AppCommon.formatDuration(totalReview);
  el.summaryStatTotal.textContent = window.AppCommon.formatDuration(totalStudy);

  window.AppCommon.setOzawaAvatar(el.summaryMentorAvatar, "laugh");
  el.summaryMentorText.textContent =
    `お疲れさま！${state.turnCompany.name}の有価証券報告書を使って ${state.turnRecords.length}問（学習時間 ${window.AppCommon.formatDuration(totalStudy)}）しっかり取り組めたね。数字の背景にある企業の特徴も意識してみるとさらに理解が深まるよ！`;

  el.summaryLogList.innerHTML = state.turnRecords
    .map((r, i) => {
      const unitSuf = r.unit ? ` ${r.unit}` : "";
      const uStr = r.userAnswer ? `${escapeHtml(r.userAnswer)}${escapeHtml(unitSuf)}` : "未入力";
      const mStr = `${window.AppCommon.formatNumber(r.modelAnswer)}${escapeHtml(unitSuf)}`;
      return `
        <div class="summary-log-item">
          <div>
            <span class="badge badge-sky">${escapeHtml(r.chapterName)}</span>
            <strong>${i + 1}. ${escapeHtml(r.label)}</strong>
          </div>
          <div style="font-variant-numeric: tabular-nums; color: var(--muted);">
            あなた：<strong>${uStr}</strong> ／ 模範：<strong>${mStr}</strong> ／ ⏱ ${window.AppCommon.formatDuration(r.totalSec)}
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
  stopTimer();
  refreshSetupHeaderStats();
  renderTemplateList();
  showScreen("setup");
}

/* ---------- Events ---------- */
el.tabListBtn.addEventListener("click", () => {
  state.setupMode = "list";
  el.tabListBtn.classList.add("active");
  el.tabRandomBtn.classList.remove("active");
  el.listPanel.classList.remove("hidden");
  el.randomPanel.classList.add("hidden");
});

el.tabRandomBtn.addEventListener("click", () => {
  state.setupMode = "random";
  el.tabRandomBtn.classList.add("active");
  el.tabListBtn.classList.remove("active");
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

el.quizAnswerInput.addEventListener("input", (e) => {
  if (e.isComposing) return;
  el.quizAnswerInput.value = window.AppCommon.formatDecimalInput(el.quizAnswerInput.value);
});
el.quizAnswerInput.addEventListener("compositionend", () => {
  el.quizAnswerInput.value = window.AppCommon.formatDecimalInput(el.quizAnswerInput.value);
});
el.quizAnswerInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && !state.answered) {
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
  if (state.lastConfig.type === "list") {
    prepareTurnFromQids(state.lastConfig.qids, state.lastConfig);
  } else {
    state.randomChapters = new Set(state.lastConfig.chapters);
    prepareTurnRandom(state.lastConfig.count);
  }
});
el.summaryBackSetupBtn.addEventListener("click", returnToSetup);

el.headerBackSetupBtn.addEventListener("click", returnToSetup);
function navigateHome(e) {
  if (e) e.preventDefault();
  if (!confirmLeaveWhileSolving()) return;
  finalizeCurrentReviewIfPending();
  stopTimer();
  state.bypassUnloadWarning = true;
  window.location.href = "index.html";
}
el.headerBrandLink.addEventListener("click", navigateHome);
el.headerHomeBtn.addEventListener("click", navigateHome);

window.addEventListener("beforeunload", (e) => {
  finalizeCurrentReviewIfPending();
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

init();
