/**
 * 学習記録・分析データ画面ロジック (v7)
 * - 階層表示：全体サマリー ／ 経営分析 ／ 日商簿記3級（仕訳・精算表）
 * - 同一問題の1回目・2回目…の試行履歴（正答率・解答時間・解説確認時間）＆伸び率表示
 * - サマリーコピー、詳細生ログCSV・伸び率サマリーCSVダウンロード
 * - PC⇄スマホ同期（同期コード・同期URL・JSONファイルによる重複排除マージ）
 */

const state = {
  counts: {
    seisanTotal: window.AppCommon.DEFAULT_SEISANHYO_TOTAL,
    shiwakeTotal: null,
    keieiQuestions: window.AppCommon.DEFAULT_KEIEI_TOTAL,
    keieiTemplates: window.AppCommon.DEFAULT_KEIEI_TEMPLATES,
  },
  activeDomain: "boki3", // "boki3" | "keiei"
  activeBokiSub: "seisanhyo", // "seisanhyo" | "shiwake"
};

const el = {
  kpiValidJournalEquiv: document.getElementById("kpi-valid-journal-equiv"),
  kpiValidBreakdown: document.getElementById("kpi-valid-breakdown"),
  kpiTotalAttempts: document.getElementById("kpi-total-attempts"),
  kpiTotalStudyTime: document.getElementById("kpi-total-study-time"),
  kpiStudyBreakdown: document.getElementById("kpi-study-breakdown"),
  kpiSeisanCoverage: document.getElementById("kpi-seisan-coverage"),
  kpiKeieiCoverage: document.getElementById("kpi-keiei-coverage"),
  kpiShiwakeCoverage: document.getElementById("kpi-shiwake-coverage"),

  copyReportBtn: document.getElementById("copy-report-btn"),
  downloadRawCsvBtn: document.getElementById("download-raw-csv-btn"),
  downloadGrowthCsvBtn: document.getElementById("download-growth-csv-btn"),
  exportFeedback: document.getElementById("export-feedback"),

  tabBoki3Btn: document.getElementById("tab-boki3-btn"),
  tabKeieiBtn: document.getElementById("tab-keiei-btn"),
  boki3Panel: document.getElementById("boki3-panel"),
  keieiPanel: document.getElementById("keiei-panel"),

  subSeisanBtn: document.getElementById("sub-seisan-btn"),
  subShiwakeBtn: document.getElementById("sub-shiwake-btn"),
  seisanDetailBox: document.getElementById("seisan-detail-box"),
  shiwakeDetailBox: document.getElementById("shiwake-detail-box"),
  keieiDetailBox: document.getElementById("keiei-detail-box"),

  // Sync elements
  copySyncCodeBtn: document.getElementById("copy-sync-code-btn"),
  copySyncUrlBtn: document.getElementById("copy-sync-url-btn"),
  downloadBackupBtn: document.getElementById("download-backup-btn"),
  syncExportMsg: document.getElementById("sync-export-msg"),

  syncImportTextarea: document.getElementById("sync-import-textarea"),
  importSyncCodeBtn: document.getElementById("import-sync-code-btn"),
  importBackupFile: document.getElementById("import-backup-file"),
  syncImportMsg: document.getElementById("sync-import-msg"),
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function downloadTextFile(filename, content, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // iOS Safari / Firefox でダウンロード開始前に無効化されないよう遅延解放
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function formatGrowthBadge(pointDiff, growthPct) {
  if (pointDiff === null || pointDiff === undefined) {
    return `<span class="growth-flat">—（1回のみ）</span>`;
  }
  const sign = pointDiff > 0 ? "+" : "";
  const cls = pointDiff > 0 ? "growth-pos" : pointDiff < 0 ? "growth-neg" : "growth-flat";
  const pctStr =
    growthPct !== null && growthPct !== undefined
      ? `（${growthPct > 0 ? "+" : ""}${growthPct}%）`
      : "";
  return `<span class="${cls}">${sign}${pointDiff}pt${pctStr}</span>`;
}

function renderSeisanPanel(se) {
  const rs = se.repeatSummary;
  const repeatText =
    rs.repeatCount > 0
      ? `初回 ${rs.avgFirstRate}% → 最新 ${rs.avgLatestRate}%（${rs.avgPointDiff >= 0 ? "+" : ""}${rs.avgPointDiff}pt）`
      : "2回以上解いた問題で自動算出";

  let tableHtml = `<div class="empty-state">まだ精算表の回答履歴がありません。精算表演習で1問採点すると、ここに試行ごとの履歴と伸び率が表示されます。</div>`;
  if (se.problemRows.length > 0) {
    const bodyRows = se.problemRows
      .map((r) => {
        const chips = r.attempts
          .map(
            (a) =>
              `<span class="attempt-chip">${a.attemptNo}回目: ${window.AppCommon.formatRateText(a.accuracyRate)} / 解答${window.AppCommon.formatDuration(a.solveSec)} / 確認${window.AppCommon.formatDuration(a.reviewSec)}</span>`
          )
          .join("");
        return `
          <tr>
            <td><strong>${escapeHtml(r.problemTitle)}</strong></td>
            <td class="num">${r.attemptCount}回</td>
            <td class="num"><strong>${r.validJournalEquiv}</strong> (${r.validAttemptCount}回)</td>
            <td class="num">${window.AppCommon.formatRateText(r.firstRate)}</td>
            <td class="num">${window.AppCommon.formatRateText(r.latestRate)}</td>
            <td class="num"><strong>${window.AppCommon.formatRateText(r.bestRate)}</strong></td>
            <td class="num">${formatGrowthBadge(r.ratePointDiff, r.rateGrowthPct)}</td>
            <td class="num">${window.AppCommon.formatDurationDelta(r.timeDiffSec)}</td>
            <td><div class="attempt-chip-list">${chips}</div></td>
          </tr>
        `;
      })
      .join("");

    tableHtml = `
      <p class="table-scroll-note">※表は左右にスクロールできます</p>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>問題</th>
              <th class="num">回数</th>
              <th class="num">有効(換算)</th>
              <th class="num">初回</th>
              <th class="num">最新</th>
              <th class="num">最高</th>
              <th class="num">正答率の伸び</th>
              <th class="num">解答時間変化</th>
              <th>試行別履歴（正答率・解答時間・解説確認時間）</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    `;
  }

  el.seisanDetailBox.innerHTML = `
    <div class="domain-head">
      <h3>日商簿記3級｜精算表演習</h3>
      <span class="badge badge-green">合格基準：70%以上</span>
    </div>
    <div class="overall-kpi-grid">
      <div class="kpi-tile" style="border-color: var(--blue); background: var(--sky-pale);">
        <span class="kpi-label" style="color: var(--blue);">有効解答数（仕訳換算）</span>
        <span class="kpi-value">${se.validJournalEquiv}</span>
        <span class="kpi-sub">有効 ${se.validCount}回（全入力＆1分以上）</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">延べ回答問題数</span>
        <span class="kpi-value">${se.totalAttempts} 問</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">網羅率（解いた問題）</span>
        <span class="kpi-value">${se.coverageRate.toFixed(1)}%</span>
        <span class="kpi-sub">${se.uniqueSolved} / ${se.totalProblems} 問（合格 ${se.passedCount}問）</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">累積学習時間</span>
        <span class="kpi-value">${window.AppCommon.formatDuration(se.totalStudySec)}</span>
        <span class="kpi-sub">解答 ${window.AppCommon.formatDuration(se.totalSolveSec)} ＋ 確認 ${window.AppCommon.formatDuration(se.totalReviewSec)}</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">反復演習の平均伸び</span>
        <span class="kpi-value" style="font-size: 0.98rem;">${repeatText}</span>
        <span class="kpi-sub">${rs.repeatTimeCount > 0 ? `時間変化平均: ${window.AppCommon.formatDurationDelta(rs.avgTimeDiffSec)}` : "対象: 複数回解答した問題"}</span>
      </div>
    </div>
    <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${Math.min(100, se.coverageRate)}%;"></div></div>
    ${tableHtml}
  `;
}

function renderShiwakePanel(sh) {
  const rs = sh.repeatSummary;
  const repeatText =
    rs.repeatCount > 0
      ? `初回 ${rs.avgFirstRate}% → 最新 ${rs.avgLatestRate}%（${rs.avgPointDiff >= 0 ? "+" : ""}${rs.avgPointDiff}pt）`
      : "仕訳統合後に自動算出";

  let chHtml = "";
  if (sh.byChapter.length > 0) {
    chHtml = `
      <p style="font-weight:800; color:var(--navy); margin:0 0 8px; font-size:0.9rem;">章別 回答内訳</p>
      <div class="breakdown-grid">
        ${sh.byChapter
          .map(
            (ch) => `
            <div class="breakdown-tile">
              <div class="breakdown-tile-title">${escapeHtml(ch.chapterName)}</div>
              <div class="breakdown-tile-meta">延べ ${ch.attempts}問 ／ 網羅 ${ch.uniqueSolved}問</div>
            </div>
          `
          )
          .join("")}
      </div>
    `;
  }

  let tableHtml = `<div class="empty-state">仕訳モジュールの統合・演習後に、ここに章別集計および問題別の試行履歴・伸び率が自動表示されます。</div>`;
  if (sh.problemRows.length > 0) {
    const bodyRows = sh.problemRows
      .map((r) => {
        const chips = r.attempts
          .map(
            (a) =>
              `<span class="attempt-chip">${a.attemptNo}回目: ${a.accuracyRate === 100 ? "正解" : "不正解"} / ${window.AppCommon.formatDuration(a.solveSec)}</span>`
          )
          .join("");
        return `
          <tr>
            <td><strong>${escapeHtml(r.problemId)}</strong></td>
            <td>${escapeHtml(r.chapterName || "—")}</td>
            <td class="num">${r.attemptCount}回</td>
            <td class="num"><strong>${r.validJournalEquiv}</strong> (${r.validAttemptCount}回)</td>
            <td class="num">${window.AppCommon.formatRateText(r.firstRate)}</td>
            <td class="num">${window.AppCommon.formatRateText(r.latestRate)}</td>
            <td class="num">${formatGrowthBadge(r.ratePointDiff, r.rateGrowthPct)}</td>
            <td><div class="attempt-chip-list">${chips}</div></td>
          </tr>
        `;
      })
      .join("");
    tableHtml = `
      <p class="table-scroll-note">※表は左右にスクロールできます</p>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>問題ID</th>
              <th>章</th>
              <th class="num">回数</th>
              <th class="num">有効(換算)</th>
              <th class="num">初回</th>
              <th class="num">最新</th>
              <th class="num">伸び</th>
              <th>試行履歴</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    `;
  }

  el.shiwakeDetailBox.innerHTML = `
    <div class="domain-head">
      <h3>日商簿記3級｜仕訳演習</h3>
      <span class="badge badge-sky">全${sh.totalProblems}問基準</span>
    </div>
    <div class="overall-kpi-grid">
      <div class="kpi-tile" style="border-color: var(--blue); background: var(--sky-pale);">
        <span class="kpi-label" style="color: var(--blue);">有効解答数（仕訳換算）</span>
        <span class="kpi-value">${sh.validJournalEquiv}</span>
        <span class="kpi-sub">有効 ${sh.validCount}回（全入力＆5秒以上）</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">延べ回答問題数</span>
        <span class="kpi-value">${sh.totalAttempts} 問</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">網羅率（解いた問題）</span>
        <span class="kpi-value">${sh.coverageRate.toFixed(1)}%</span>
        <span class="kpi-sub">${sh.uniqueSolved} / ${sh.totalProblems} 問</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">累積学習時間</span>
        <span class="kpi-value">${window.AppCommon.formatDuration(sh.totalStudySec)}</span>
        <span class="kpi-sub">解答 ${window.AppCommon.formatDuration(sh.totalSolveSec)} ＋ 確認 ${window.AppCommon.formatDuration(sh.totalReviewSec)}</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">反復演習の平均伸び</span>
        <span class="kpi-value" style="font-size: 0.98rem;">${repeatText}</span>
      </div>
    </div>
    <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${Math.min(100, sh.coverageRate)}%;"></div></div>
    ${chHtml}
    ${tableHtml}
  `;
}

function renderKeieiPanel(ke) {
  let breakdownHtml = "";
  if (ke.byCompany.length > 0 || ke.byChapter.length > 0) {
    breakdownHtml += `
      <p style="font-weight:800; color:var(--navy); margin:0 0 8px; font-size:0.9rem;">企業別 回答内訳</p>
      <div class="breakdown-grid">
        ${ke.byCompany
          .map(
            (c) => `
            <div class="breakdown-tile">
              <div class="breakdown-tile-title">${escapeHtml(c.companyName)}</div>
              <div class="breakdown-tile-meta">延べ ${c.attempts}問（網羅 ${c.uniqueSolved}問） ／ ⏱ ${window.AppCommon.formatDuration(c.studySec)}</div>
            </div>
          `
          )
          .join("")}
      </div>
      <p style="font-weight:800; color:var(--navy); margin:0 0 8px; font-size:0.9rem;">章別 回答内訳</p>
      <div class="breakdown-grid">
        ${ke.byChapter
          .map(
            (ch) => `
            <div class="breakdown-tile">
              <div class="breakdown-tile-title">${escapeHtml(ch.chapterName)}</div>
              <div class="breakdown-tile-meta">延べ ${ch.attempts}問（${ch.uniqueTemplates}テーマ） ／ ⏱ ${window.AppCommon.formatDuration(ch.studySec)}</div>
            </div>
          `
          )
          .join("")}
      </div>
    `;
  }

  let tableHtml = `<div class="empty-state">まだ経営分析の回答履歴がありません。経営分析演習で解答を送信すると、企業別・章別の集計と解答時間履歴がここに記録されます。</div>`;
  if (ke.problemRows.length > 0) {
    const bodyRows = ke.problemRows
      .map((r) => {
        const chips = r.attempts
          .map(
            (a) =>
              `<span class="attempt-chip">${a.attemptNo}回目: 解答${window.AppCommon.formatDuration(a.solveSec)} ＋ 確認${window.AppCommon.formatDuration(a.reviewSec)}</span>`
          )
          .join("");
        return `
          <tr>
            <td><span class="badge badge-sky">${escapeHtml(r.chapterName)}</span> <strong>${escapeHtml(r.problemTitle)}</strong></td>
            <td class="num">${r.attemptCount}回</td>
            <td class="num">${window.AppCommon.formatDuration(r.firstSolveSec)}</td>
            <td class="num">${window.AppCommon.formatDuration(r.latestSolveSec)}</td>
            <td class="num">${window.AppCommon.formatDurationDelta(r.timeDiffSec)}</td>
            <td class="num">${window.AppCommon.formatDuration(r.totalStudySec)}</td>
            <td><div class="attempt-chip-list">${chips}</div></td>
          </tr>
        `;
      })
      .join("");
    tableHtml = `
      <p class="table-scroll-note">※表は左右にスクロールできます</p>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>設問（企業）</th>
              <th class="num">回数</th>
              <th class="num">初回解答</th>
              <th class="num">最新解答</th>
              <th class="num">時間変化</th>
              <th class="num">累計学習</th>
              <th>試行別履歴（解答時間・確認時間）</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    `;
  }

  el.keieiDetailBox.innerHTML = `
    <div class="domain-head">
      <h3>経営分析演習（4社・全${ke.totalQuestions}問）</h3>
      <span class="badge badge-navy">正誤非表示・自己確認方式</span>
    </div>
    <div class="overall-kpi-grid">
      <div class="kpi-tile">
        <span class="kpi-label">延べ回答問題数</span>
        <span class="kpi-value">${ke.totalAttempts} 問</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">設問テーマ網羅率</span>
        <span class="kpi-value">${ke.templateCoverageRate.toFixed(1)}%</span>
        <span class="kpi-sub">${ke.uniqueTemplates} / ${ke.totalTemplates} テーマ</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">企業×設問 網羅率</span>
        <span class="kpi-value">${ke.questionCoverageRate.toFixed(1)}%</span>
        <span class="kpi-sub">${ke.uniqueQuestions} / ${ke.totalQuestions} 問</span>
      </div>
      <div class="kpi-tile">
        <span class="kpi-label">累積学習時間</span>
        <span class="kpi-value">${window.AppCommon.formatDuration(ke.totalStudySec)}</span>
        <span class="kpi-sub">解答 ${window.AppCommon.formatDuration(ke.totalSolveSec)} ＋ 確認 ${window.AppCommon.formatDuration(ke.totalReviewSec)}</span>
      </div>
    </div>
    <div class="coverage-bar-track"><div class="coverage-bar-fill" style="width:${Math.min(100, ke.templateCoverageRate)}%;"></div></div>
    ${breakdownHtml}
    ${tableHtml}
  `;
}

function renderAll() {
  const all = window.AppCommon.getOverallAnalytics(state.counts);

  el.kpiValidJournalEquiv.textContent = `${all.totalValidJournalEquiv}`;
  el.kpiValidBreakdown.textContent = `仕訳 ${all.shiwake.validJournalEquiv} ＋ 精算表 ${all.seisanhyo.validJournalEquiv}`;
  el.kpiTotalAttempts.textContent = `${all.totalAttempts} 問`;
  el.kpiTotalStudyTime.textContent = window.AppCommon.formatDuration(all.totalStudySec);
  el.kpiStudyBreakdown.textContent =
    `解答 ${window.AppCommon.formatDuration(all.totalSolveSec)} ＋ 確認 ${window.AppCommon.formatDuration(all.totalReviewSec)}`;
  el.kpiSeisanCoverage.textContent = `${all.seisanhyo.coverageRate.toFixed(1)}% (${all.seisanhyo.uniqueSolved}/${all.seisanhyo.totalProblems})`;
  el.kpiKeieiCoverage.textContent = `${all.keiei.templateCoverageRate.toFixed(1)}% (${all.keiei.uniqueTemplates}/${all.keiei.totalTemplates})`;
  el.kpiShiwakeCoverage.textContent = `${all.shiwake.coverageRate.toFixed(1)}% (${all.shiwake.uniqueSolved}/${all.shiwake.totalProblems})`;

  renderSeisanPanel(all.seisanhyo);
  renderShiwakePanel(all.shiwake);
  renderKeieiPanel(all.keiei);
}

function setDomainTab(domain) {
  state.activeDomain = domain;
  el.tabBoki3Btn.classList.toggle("active", domain === "boki3");
  el.tabKeieiBtn.classList.toggle("active", domain === "keiei");
  el.boki3Panel.classList.toggle("hidden", domain !== "boki3");
  el.keieiPanel.classList.toggle("hidden", domain !== "keiei");
}

function setBokiSubTab(sub) {
  state.activeBokiSub = sub;
  el.subSeisanBtn.classList.toggle("active", sub === "seisanhyo");
  el.subShiwakeBtn.classList.toggle("active", sub === "shiwake");
  el.seisanDetailBox.classList.toggle("hidden", sub !== "seisanhyo");
  el.shiwakeDetailBox.classList.toggle("hidden", sub !== "shiwake");
}

/* ---------- Events ---------- */
el.tabBoki3Btn.addEventListener("click", () => setDomainTab("boki3"));
el.tabKeieiBtn.addEventListener("click", () => setDomainTab("keiei"));
el.subSeisanBtn.addEventListener("click", () => setBokiSubTab("seisanhyo"));
el.subShiwakeBtn.addEventListener("click", () => setBokiSubTab("shiwake"));

el.copyReportBtn.addEventListener("click", async () => {
  const ok = await copyText(window.AppCommon.buildAnalyticsReportText(state.counts));
  el.exportFeedback.classList.remove("hidden", "is-err");
  if (ok) {
    el.exportFeedback.textContent = "✅ 集計サマリーをコピーしました！";
  } else {
    el.exportFeedback.classList.add("is-err");
    el.exportFeedback.textContent = "コピーに失敗しました。ブラウザの権限設定をご確認ください。";
  }
  setTimeout(() => el.exportFeedback.classList.add("hidden"), 2500);
});

el.downloadRawCsvBtn.addEventListener("click", () => {
  const csv = window.AppCommon.buildDetailedLogsCsv();
  const stamp = window.AppCommon.getJstDateStamp();
  downloadTextFile(`ozawa_study_logs_${stamp}.csv`, csv, "text/csv;charset=utf-8");
});

el.downloadGrowthCsvBtn.addEventListener("click", () => {
  const csv = window.AppCommon.buildGrowthSummaryCsv(state.counts);
  const stamp = window.AppCommon.getJstDateStamp();
  downloadTextFile(`ozawa_growth_summary_${stamp}.csv`, csv, "text/csv;charset=utf-8");
});

/* ---------- PC <-> Phone Sync Handlers (gzipコンパクトV2対応) ---------- */
el.copySyncCodeBtn.addEventListener("click", async () => {
  const code = await window.AppCommon.exportSyncCode();
  const ok = await copyText(code);
  el.syncExportMsg.classList.remove("hidden", "is-err");
  if (ok) {
    el.syncExportMsg.textContent = "✅ 同期コードをコピーしました！LINEやSlackの自分メモに貼り、もう一方の端末で読み込んでください。";
  } else {
    el.syncExportMsg.classList.add("is-err");
    el.syncExportMsg.textContent = "クリップボードへのコピーに失敗しました。「JSONファイル保存」をご利用ください。";
  }
});

el.copySyncUrlBtn.addEventListener("click", async () => {
  const code = await window.AppCommon.exportSyncCode();
  const baseUrl = window.location.href.split("#")[0].split("?")[0];
  const syncUrl = `${baseUrl}#sync=${encodeURIComponent(code)}`;
  if (syncUrl.length > 7500) {
    el.syncExportMsg.classList.remove("hidden");
    el.syncExportMsg.classList.add("is-err");
    el.syncExportMsg.textContent = "記録件数が非常に多いためURL長の上限を超えました。「同期コードをコピー」または「JSONファイル保存」を使ってください。";
    return;
  }
  const ok = await copyText(syncUrl);
  el.syncExportMsg.classList.remove("hidden", "is-err");
  if (ok) {
    el.syncExportMsg.textContent = "✅ 同期用URL（圧縮済み）をコピーしました！もう一方の端末のブラウザで開くと自動で統合できます。";
  } else {
    el.syncExportMsg.classList.add("is-err");
    el.syncExportMsg.textContent = "クリップボードへのコピーに失敗しました。「JSONファイル保存」をご利用ください。";
  }
});

el.downloadBackupBtn.addEventListener("click", () => {
  const json = JSON.stringify(window.AppCommon.exportSyncPayload(), null, 2);
  const stamp = window.AppCommon.getJstDateStamp();
  downloadTextFile(`ozawa_sync_backup_${stamp}.json`, json, "application/json;charset=utf-8");
  el.syncExportMsg.classList.remove("hidden", "is-err");
  el.syncExportMsg.textContent = "✅ バックアップファイル（.json）を保存しました。";
});

el.importSyncCodeBtn.addEventListener("click", async () => {
  try {
    const res = await window.AppCommon.importAndMergeSyncData(el.syncImportTextarea.value);
    el.syncImportTextarea.value = "";
    el.syncImportMsg.classList.remove("hidden", "is-err");
    el.syncImportMsg.textContent = `✅ 同期完了！新たに ${res.addedLogs}件の学習ログを統合しました（合計 ${res.totalLogs}件）。`;
    renderAll();
  } catch (err) {
    el.syncImportMsg.classList.remove("hidden");
    el.syncImportMsg.classList.add("is-err");
    el.syncImportMsg.textContent = `エラー：${err.message}`;
  }
});

el.importBackupFile.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const res = await window.AppCommon.importAndMergeSyncData(String(reader.result || ""));
      el.syncImportMsg.classList.remove("hidden", "is-err");
      el.syncImportMsg.textContent = `✅ ファイルから同期完了！新たに ${res.addedLogs}件を統合しました（合計 ${res.totalLogs}件）。`;
      renderAll();
    } catch (err) {
      el.syncImportMsg.classList.remove("hidden");
      el.syncImportMsg.classList.add("is-err");
      el.syncImportMsg.textContent = `エラー：${err.message}`;
    }
    el.importBackupFile.value = "";
  };
  reader.readAsText(file);
});

async function checkHashSyncImport() {
  const hash = window.location.hash || "";
  if (!hash.startsWith("#sync=")) return false;
  history.replaceState(null, "", window.location.pathname + window.location.search);
  let code = "";
  try {
    code = decodeURIComponent(hash.slice("#sync=".length));
  } catch {
    alert("同期用URLが途中で切れているため読み込めませんでした。「同期コードをコピー」または「JSONファイル保存」をお試しください。");
    return false;
  }
  const ok = confirm("別の端末から共有された学習記録を、この端末の記録と統合（マージ）しますか？\n（※現在の端末の記録は消えず、両方の履歴が合算されます）");
  if (!ok) return false;
  try {
    const res = await window.AppCommon.importAndMergeSyncData(code);
    alert(`同期が完了しました！\n新しく ${res.addedLogs} 件の記録を統合しました（合計 ${res.totalLogs} 件）。`);
    return true;
  } catch (err) {
    alert(`同期に失敗しました：${err.message}`);
    return false;
  }
}

window.addEventListener("hashchange", async () => {
  const imported = await checkHashSyncImport();
  if (imported) renderAll();
});

window.addEventListener("pageshow", (e) => {
  if (e.persisted) renderAll();
});

window.addEventListener("storage", () => {
  renderAll();
});

async function init() {
  await checkHashSyncImport();
  try {
    const [rSe, rKe] = await Promise.all([
      fetch("./data/seisanhyo_data.json").catch(() => null),
      fetch("./data/keiei_data.json").catch(() => null),
    ]);
    if (rSe && rSe.ok) {
      const arr = await rSe.json();
      if (Array.isArray(arr) && arr.length) state.counts.seisanTotal = arr.length;
    }
    if (rKe && rKe.ok) {
      const kd = await rKe.json();
      if (kd.questions) state.counts.keieiQuestions = kd.questions.length;
      if (kd.templates) state.counts.keieiTemplates = kd.templates.length;
    }
  } catch {}
  if (window.AppCommon.ENABLE_SHIWAKE_DATA_FETCH) {
    try {
      const rSh = await fetch("./data/shiwake_data.json");
      if (rSh.ok) {
        const arrSh = await rSh.json();
        if (Array.isArray(arrSh) && arrSh.length) {
          state.counts.shiwakeTotal = arrSh.length;
          window.AppCommon.setShiwakeTotalCount(arrSh.length);
        }
      }
    } catch {}
  }

  renderAll();
}

init();
