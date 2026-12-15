/**
 * OZAWA SEMINAR 学習支援アプリ 共通基盤 (v7)
 * - 精算表・仕訳・経営分析の統一学習ログ（回答送信時に+1、解説確認完了で復習時間加算）
 * - 累積学習時間（解答時間＋解説確認時間に厳密限定）
 * - 同一問題の試行別履歴（1回目・2回目…の解答時間・正答率）＆伸び率算出
 * - CSV出力（詳細生ログCSV・伸び率サマリーCSV）＆ワンタップコピー
 * - PC⇄スマホ学習記録連携（重複排除マージ同期コード／同期URL／JSONファイル）
 */

const SEISANHYO_PROGRESS_KEY = "ozawa_seminar_seisanhyo_prod_v1";
const SHIWAKE_ANALYTICS_KEY = "ozawa_seminar_shiwake_analytics_v1";
const STUDY_LOGS_KEY = "ozawa_seminar_study_logs_v1";

const PASS_RATE = 70;
const DEFAULT_SEISANHYO_TOTAL = 30;
const DEFAULT_SHIWAKE_TOTAL = 300;
const DEFAULT_KEIEI_TOTAL = 169;
const DEFAULT_KEIEI_TEMPLATES = 43;

const OZAWA_IMG_PATHS = {
  default: "./picture/ozawasensei/ozawa_default.png",
  laugh: "./picture/ozawasensei/ozawa_laugh.png",
  angry: "./picture/ozawasensei/ozawa_angry.png",
};

function buildMissingImagePlaceholder(mood) {
  const fileMap = { default: "ozawa_default.png", laugh: "ozawa_laugh.png", angry: "ozawa_angry.png" };
  const labelMap = { default: "通常", laugh: "笑顔", angry: "怒り" };
  const fname = fileMap[mood] || "ozawa_default.png";
  const moodLbl = labelMap[mood] || "通常";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
    <rect width="120" height="120" fill="#ebf5fd"/>
    <rect x="8" y="8" width="104" height="104" rx="12" fill="none" stroke="#8fb1d8" stroke-width="2" stroke-dasharray="5 4"/>
    <text x="60" y="48" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="bold" fill="#122c52">小澤先生(${moodLbl})</text>
    <text x="60" y="68" text-anchor="middle" font-family="sans-serif" font-size="9.5" fill="#2d64b3">画像未配置</text>
    <text x="60" y="86" text-anchor="middle" font-family="monospace" font-size="8.2" fill="#5a6d85">${fname}</text>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function calcRate1(numerator, denominator) {
  if (!denominator || denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function genLogId() {
  return `L_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function csvEscape(val) {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

window.AppCommon = {
  PASS_RATE,
  DEFAULT_SEISANHYO_TOTAL,
  DEFAULT_SHIWAKE_TOTAL,
  DEFAULT_KEIEI_TOTAL,
  DEFAULT_KEIEI_TEMPLATES,

  formatDuration(totalSeconds) {
    if (totalSeconds === null || totalSeconds === undefined || Number.isNaN(Number(totalSeconds))) {
      return "--分--秒";
    }
    const sec = Math.max(0, Math.floor(Number(totalSeconds)));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return `${h}時間${String(m).padStart(2, "0")}分${String(s).padStart(2, "0")}秒`;
    }
    return `${String(m).padStart(2, "0")}分${String(s).padStart(2, "0")}秒`;
  },

  formatDurationDelta(deltaSec) {
    if (deltaSec === null || deltaSec === undefined || Number.isNaN(Number(deltaSec))) return "—";
    const d = Math.round(Number(deltaSec));
    if (d === 0) return "±0秒";
    const sign = d > 0 ? "+" : "-";
    const abs = Math.abs(d);
    const m = Math.floor(abs / 60);
    const s = abs % 60;
    if (m > 0) return `${sign}${m}分${String(s).padStart(2, "0")}秒`;
    return `${sign}${s}秒`;
  },

  /* =========================================================
     統一詳細ログ（1行＝1回答送信試行）
     ========================================================= */
  getStudyLogs() {
    try {
      const arr = JSON.parse(localStorage.getItem(STUDY_LOGS_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  },

  _saveStudyLogs(logs) {
    try {
      localStorage.setItem(STUDY_LOGS_KEY, JSON.stringify(logs));
    } catch {
      // ignore quota error
    }
  },

  /**
   * 回答送信時に1試行を追加して logId を返す
   */
  appendStudyLog(entry) {
    const logs = this.getStudyLogs();
    const prevCount = logs.filter(
      (l) => l.subdomain === entry.subdomain && l.problemId === entry.problemId
    ).length;

    const solveSec = Math.max(0, Math.floor(Number(entry.solveSec) || 0));
    const reviewSec = Math.max(0, Math.floor(Number(entry.reviewSec) || 0));

    const record = {
      logId: entry.logId || genLogId(),
      timestamp: entry.timestamp || new Date().toISOString(),
      domain: entry.domain || (entry.subdomain === "keiei" ? "keiei" : "boki3"),
      subdomain: entry.subdomain, // "seisanhyo" | "shiwake" | "keiei"
      companyId: entry.companyId || "",
      companyName: entry.companyName || "",
      chapterNo: entry.chapterNo !== undefined && entry.chapterNo !== null ? String(entry.chapterNo) : "",
      chapterName: entry.chapterName || "",
      problemId: String(entry.problemId || ""),
      templateId: entry.templateId ? String(entry.templateId) : "",
      problemTitle: entry.problemTitle || String(entry.problemId || ""),
      attemptNo: entry.attemptNo || prevCount + 1,
      score: entry.score !== undefined ? entry.score : null,
      maxScore: entry.maxScore !== undefined ? entry.maxScore : null,
      accuracyRate: entry.accuracyRate !== undefined ? entry.accuracyRate : null,
      solveSec,
      reviewSec,
      totalStudySec: solveSec + reviewSec,
      reviewCompleted: Boolean(entry.reviewCompleted),
      userAnswer: entry.userAnswer !== undefined ? String(entry.userAnswer) : "",
    };

    logs.push(record);
    this._saveStudyLogs(logs);
    return record;
  },

  /**
   * 「解答・途中式（解説）を確認し終わった」ボタン押下時に復習時間を確定加算する
   */
  finishStudyReview(logId, reviewSec) {
    if (!logId) return null;
    const logs = this.getStudyLogs();
    const target = logs.find((l) => l.logId === logId);
    if (!target) return null;
    const rSec = Math.max(0, Math.floor(Number(reviewSec) || 0));
    target.reviewSec = rSec;
    target.totalStudySec = (Number(target.solveSec) || 0) + rSec;
    target.reviewCompleted = true;
    this._saveStudyLogs(logs);
    return target;
  },

  /* =========================================================
     精算表の記録（一覧画面互換＋詳細ログ連動）
     ========================================================= */
  getSeisanhyoProgress() {
    try {
      return JSON.parse(localStorage.getItem(SEISANHYO_PROGRESS_KEY) || "{}");
    } catch {
      return {};
    }
  },

  saveSeisanhyoResult(problemId, problemTitle, correctCount, totalCount, elapsedSec) {
    const progress = this.getSeisanhyoProgress();
    const rate = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
    const prev = progress[problemId];

    let bestScore = correctCount;
    let bestTotal = totalCount;
    let bestRate = rate;
    let bestTimeSec = elapsedSec;

    if (prev && prev.bestRate !== undefined) {
      const prevHigher =
        prev.bestRate > rate ||
        (prev.bestRate === rate && (prev.bestScore || 0) > correctCount);
      const exactTie =
        prev.bestRate === rate && (prev.bestScore || 0) === correctCount;

      if (prevHigher) {
        bestScore = prev.bestScore;
        bestTotal = prev.bestTotal;
        bestRate = prev.bestRate;
        bestTimeSec = prev.bestTimeSec ?? null;
      } else if (exactTie) {
        if (prev.bestTimeSec !== null && prev.bestTimeSec !== undefined && prev.bestTimeSec < elapsedSec) {
          bestTimeSec = prev.bestTimeSec;
        }
      }
    }

    const attempts = (prev ? prev.attempts : 0) + 1;
    progress[problemId] = {
      bestScore,
      bestTotal,
      bestRate,
      bestTimeSec,
      lastScore: correctCount,
      lastTotal: totalCount,
      lastRate: rate,
      lastTimeSec: elapsedSec,
      attempts,
      passed: bestRate >= PASS_RATE,
      perfect: bestRate === 100,
    };

    try {
      localStorage.setItem(SEISANHYO_PROGRESS_KEY, JSON.stringify(progress));
    } catch {}

    // 詳細履歴ログにも追記（解説確認時間は後で finishStudyReview で確定）
    const log = this.appendStudyLog({
      domain: "boki3",
      subdomain: "seisanhyo",
      problemId,
      problemTitle: problemTitle || problemId,
      attemptNo: attempts,
      score: correctCount,
      maxScore: totalCount,
      accuracyRate: calcRate1(correctCount, totalCount),
      solveSec: elapsedSec,
      reviewSec: 0,
      reviewCompleted: false,
    });

    return { record: progress[problemId], logId: log.logId };
  },

  /* =========================================================
     仕訳の記録（仕訳モジュール統合用インターフェース）
     ========================================================= */
  _getRawShiwakeStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SHIWAKE_ANALYTICS_KEY) || "null");
      if (parsed && typeof parsed === "object") {
        return {
          totalAttempts: Number(parsed.totalAttempts) || 0,
          totalProblems: Number(parsed.totalProblems) || DEFAULT_SHIWAKE_TOTAL,
          solvedProblems: parsed.solvedProblems && typeof parsed.solvedProblems === "object" ? parsed.solvedProblems : {},
          chapters: parsed.chapters && typeof parsed.chapters === "object" ? parsed.chapters : {},
        };
      }
    } catch {}
    return { totalAttempts: 0, totalProblems: DEFAULT_SHIWAKE_TOTAL, solvedProblems: {}, chapters: {} };
  },

  _saveRawShiwakeStore(store) {
    try {
      localStorage.setItem(SHIWAKE_ANALYTICS_KEY, JSON.stringify(store));
    } catch {}
  },

  setShiwakeTotalCount(totalCount) {
    const n = Number(totalCount);
    if (!n || n <= 0) return;
    const store = this._getRawShiwakeStore();
    store.totalProblems = n;
    this._saveRawShiwakeStore(store);
  },

  /**
   * 仕訳で回答送信時に呼ぶ。logId を返すので解説確認完了時に finishStudyReview(logId, reviewSec) を呼べる。
   */
  recordShiwakeAnswer(problemId, chapterNo = "", chapterName = "", isCorrect = false, solveSec = 0) {
    if (!problemId) return null;
    const store = this._getRawShiwakeStore();
    store.totalAttempts += 1;

    const pid = String(problemId);
    const prev = store.solvedProblems[pid] || { attempts: 0, correct: 0 };
    prev.attempts += 1;
    if (isCorrect) prev.correct += 1;
    if (chapterNo !== "" && chapterNo !== null && chapterNo !== undefined) {
      prev.chapterNo = String(chapterNo);
    }
    store.solvedProblems[pid] = prev;

    if (chapterNo !== "" && chapterNo !== null && chapterNo !== undefined) {
      const cKey = String(chapterNo);
      const ch = store.chapters[cKey] || {
        chapterNo: cKey,
        chapterName: chapterName || `第${cKey}章`,
        attempts: 0,
        uniqueIds: [],
      };
      if (chapterName) ch.chapterName = chapterName;
      ch.attempts += 1;
      if (!ch.uniqueIds.includes(pid)) ch.uniqueIds.push(pid);
      store.chapters[cKey] = ch;
    }

    this._saveRawShiwakeStore(store);

    const log = this.appendStudyLog({
      domain: "boki3",
      subdomain: "shiwake",
      chapterNo,
      chapterName: chapterName || (chapterNo ? `第${chapterNo}章` : ""),
      problemId: pid,
      problemTitle: pid,
      attemptNo: prev.attempts,
      score: isCorrect ? 1 : 0,
      maxScore: 1,
      accuracyRate: isCorrect ? 100 : 0,
      solveSec,
      reviewSec: 0,
      reviewCompleted: false,
    });
    return log.logId;
  },

  /* =========================================================
     経営分析の記録（正誤なし・回答送信時に+1＆解説確認時間加算）
     ========================================================= */
  recordKeieiAnswer({ uid, qid, companyId, companyName, chapterNo, chapterName, label, solveSec, userAnswer }) {
    const log = this.appendStudyLog({
      domain: "keiei",
      subdomain: "keiei",
      companyId,
      companyName,
      chapterNo,
      chapterName,
      problemId: uid,
      templateId: qid,
      problemTitle: `${label}（${companyName}）`,
      score: null,
      maxScore: null,
      accuracyRate: null,
      solveSec,
      reviewSec: 0,
      reviewCompleted: false,
      userAnswer: userAnswer || "",
    });
    return log.logId;
  },

  /* =========================================================
     集計・伸び率計算エンジン
     ========================================================= */
  _buildProblemHistoryStats(logsForSubdomain) {
    const byProb = new Map();
    const sorted = [...logsForSubdomain].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    sorted.forEach((log) => {
      const key = log.problemId;
      if (!byProb.has(key)) {
        byProb.set(key, {
          problemId: log.problemId,
          templateId: log.templateId || "",
          problemTitle: log.problemTitle || log.problemId,
          companyName: log.companyName || "",
          chapterNo: log.chapterNo || "",
          chapterName: log.chapterName || "",
          attempts: [],
        });
      }
      byProb.get(key).attempts.push(log);
    });

    const rows = [];
    let repeatCount = 0;
    let sumFirstRate = 0;
    let sumLatestRate = 0;
    let sumBestRate = 0;
    let repeatTimeCount = 0;
    let sumFirstSec = 0;
    let sumLatestSec = 0;

    byProb.forEach((item) => {
      const list = item.attempts;
      const first = list[0];
      const latest = list[list.length - 1];
      const hasRate = first.accuracyRate !== null && first.accuracyRate !== undefined;

      let bestRate = null;
      let ratePointDiff = null;
      let rateGrowthPct = null;

      if (hasRate) {
        bestRate = Math.max(...list.map((x) => Number(x.accuracyRate) || 0));
        if (list.length >= 2) {
          ratePointDiff = Math.round((latest.accuracyRate - first.accuracyRate) * 10) / 10;
          rateGrowthPct =
            first.accuracyRate > 0
              ? Math.round(((latest.accuracyRate - first.accuracyRate) / first.accuracyRate) * 1000) / 10
              : null;
          repeatCount += 1;
          sumFirstRate += first.accuracyRate;
          sumLatestRate += latest.accuracyRate;
          sumBestRate += bestRate;
        }
      }

      let timeDiffSec = null;
      if (list.length >= 2) {
        timeDiffSec = latest.solveSec - first.solveSec;
        repeatTimeCount += 1;
        sumFirstSec += first.solveSec;
        sumLatestSec += latest.solveSec;
      }

      const totalStudySec = list.reduce((acc, x) => acc + (Number(x.totalStudySec) || 0), 0);
      const totalSolveSec = list.reduce((acc, x) => acc + (Number(x.solveSec) || 0), 0);
      const totalReviewSec = list.reduce((acc, x) => acc + (Number(x.reviewSec) || 0), 0);

      rows.push({
        ...item,
        attemptCount: list.length,
        firstRate: hasRate ? first.accuracyRate : null,
        latestRate: hasRate ? latest.accuracyRate : null,
        bestRate,
        ratePointDiff,
        rateGrowthPct,
        firstSolveSec: first.solveSec,
        latestSolveSec: latest.solveSec,
        timeDiffSec,
        totalSolveSec,
        totalReviewSec,
        totalStudySec,
      });
    });

    rows.sort((a, b) => a.problemId.localeCompare(b.problemId, "ja"));

    return {
      problemRows: rows,
      repeatSummary: {
        repeatCount,
        avgFirstRate: repeatCount ? Math.round((sumFirstRate / repeatCount) * 10) / 10 : null,
        avgLatestRate: repeatCount ? Math.round((sumLatestRate / repeatCount) * 10) / 10 : null,
        avgBestRate: repeatCount ? Math.round((sumBestRate / repeatCount) * 10) / 10 : null,
        avgPointDiff: repeatCount
          ? Math.round(((sumLatestRate - sumFirstRate) / repeatCount) * 10) / 10
          : null,
        avgGrowthPct:
          repeatCount && sumFirstRate > 0
            ? Math.round(((sumLatestRate - sumFirstRate) / sumFirstRate) * 1000) / 10
            : null,
        repeatTimeCount,
        avgFirstSolveSec: repeatTimeCount ? Math.round(sumFirstSec / repeatTimeCount) : null,
        avgLatestSolveSec: repeatTimeCount ? Math.round(sumLatestSec / repeatTimeCount) : null,
        avgTimeDiffSec: repeatTimeCount ? Math.round((sumLatestSec - sumFirstSec) / repeatTimeCount) : null,
      },
    };
  },

  getSeisanhyoAnalytics(totalProblems = DEFAULT_SEISANHYO_TOTAL) {
    const progress = this.getSeisanhyoProgress();
    const logs = this.getStudyLogs().filter((l) => l.subdomain === "seisanhyo");
    const entries = Object.values(progress);

    const progressAttempts = entries.reduce((acc, rec) => acc + (Number(rec.attempts) || 0), 0);
    const totalAttempts = Math.max(progressAttempts, logs.length);
    const uniqueSet = new Set([
      ...Object.keys(progress).filter((k) => (Number(progress[k].attempts) || 0) > 0),
      ...logs.map((l) => l.problemId),
    ]);
    const uniqueSolved = uniqueSet.size;
    const passedCount = entries.filter((rec) => rec && rec.bestRate >= PASS_RATE).length;
    const denom = totalProblems > 0 ? totalProblems : DEFAULT_SEISANHYO_TOTAL;

    const totalSolveSec = logs.reduce((acc, l) => acc + (Number(l.solveSec) || 0), 0);
    const totalReviewSec = logs.reduce((acc, l) => acc + (Number(l.reviewSec) || 0), 0);
    const totalStudySec = logs.reduce((acc, l) => acc + (Number(l.totalStudySec) || 0), 0);
    const avgRate = logs.length
      ? Math.round((logs.reduce((acc, l) => acc + (Number(l.accuracyRate) || 0), 0) / logs.length) * 10) / 10
      : null;

    const { problemRows, repeatSummary } = this._buildProblemHistoryStats(logs);

    return {
      totalAttempts,
      uniqueSolved,
      totalProblems: denom,
      coverageRate: calcRate1(uniqueSolved, denom),
      passedCount,
      avgRate,
      totalSolveSec,
      totalReviewSec,
      totalStudySec,
      problemRows,
      repeatSummary,
    };
  },

  getShiwakeAnalytics(overrideTotal = null) {
    const store = this._getRawShiwakeStore();
    const logs = this.getStudyLogs().filter((l) => l.subdomain === "shiwake");
    const totalProblems =
      overrideTotal && overrideTotal > 0 ? overrideTotal : store.totalProblems || DEFAULT_SHIWAKE_TOTAL;

    const uniqueSet = new Set([...Object.keys(store.solvedProblems), ...logs.map((l) => l.problemId)]);
    const uniqueSolved = uniqueSet.size;
    const totalAttempts = Math.max(store.totalAttempts, logs.length);

    const byChapter = Object.values(store.chapters)
      .map((ch) => ({
        chapterNo: ch.chapterNo,
        chapterName: ch.chapterName,
        attempts: Number(ch.attempts) || 0,
        uniqueSolved: Array.isArray(ch.uniqueIds) ? ch.uniqueIds.length : 0,
      }))
      .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo));

    const totalSolveSec = logs.reduce((acc, l) => acc + (Number(l.solveSec) || 0), 0);
    const totalReviewSec = logs.reduce((acc, l) => acc + (Number(l.reviewSec) || 0), 0);
    const totalStudySec = logs.reduce((acc, l) => acc + (Number(l.totalStudySec) || 0), 0);
    const avgRate = logs.length
      ? Math.round((logs.reduce((acc, l) => acc + (Number(l.accuracyRate) || 0), 0) / logs.length) * 10) / 10
      : null;

    const { problemRows, repeatSummary } = this._buildProblemHistoryStats(logs);

    return {
      totalAttempts,
      uniqueSolved,
      totalProblems,
      coverageRate: calcRate1(uniqueSolved, totalProblems),
      byChapter,
      avgRate,
      totalSolveSec,
      totalReviewSec,
      totalStudySec,
      problemRows,
      repeatSummary,
    };
  },

  getKeieiAnalytics(totalQuestions = DEFAULT_KEIEI_TOTAL, totalTemplates = DEFAULT_KEIEI_TEMPLATES) {
    const logs = this.getStudyLogs().filter((l) => l.subdomain === "keiei");
    const totalAttempts = logs.length;
    const uniqueQuestionIds = new Set(logs.map((l) => l.problemId));
    const uniqueTemplateIds = new Set(logs.map((l) => l.templateId).filter(Boolean));

    const byCompanyMap = new Map();
    const byChapterMap = new Map();

    logs.forEach((l) => {
      const cKey = l.companyId || l.companyName || "unknown";
      if (!byCompanyMap.has(cKey)) {
        byCompanyMap.set(cKey, {
          companyId: l.companyId,
          companyName: l.companyName || cKey,
          attempts: 0,
          uniqueSet: new Set(),
          studySec: 0,
        });
      }
      const cObj = byCompanyMap.get(cKey);
      cObj.attempts += 1;
      cObj.uniqueSet.add(l.problemId);
      cObj.studySec += Number(l.totalStudySec) || 0;

      const chKey = l.chapterNo || "0";
      if (!byChapterMap.has(chKey)) {
        byChapterMap.set(chKey, {
          chapterNo: chKey,
          chapterName: l.chapterName || `第${chKey}章`,
          attempts: 0,
          uniqueTemplates: new Set(),
          studySec: 0,
        });
      }
      const chObj = byChapterMap.get(chKey);
      chObj.attempts += 1;
      if (l.templateId) chObj.uniqueTemplates.add(l.templateId);
      chObj.studySec += Number(l.totalStudySec) || 0;
    });

    const byCompany = Array.from(byCompanyMap.values()).map((x) => ({
      companyId: x.companyId,
      companyName: x.companyName,
      attempts: x.attempts,
      uniqueSolved: x.uniqueSet.size,
      studySec: x.studySec,
    }));

    const byChapter = Array.from(byChapterMap.values())
      .map((x) => ({
        chapterNo: x.chapterNo,
        chapterName: x.chapterName,
        attempts: x.attempts,
        uniqueTemplates: x.uniqueTemplates.size,
        studySec: x.studySec,
      }))
      .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo));

    const totalSolveSec = logs.reduce((acc, l) => acc + (Number(l.solveSec) || 0), 0);
    const totalReviewSec = logs.reduce((acc, l) => acc + (Number(l.reviewSec) || 0), 0);
    const totalStudySec = logs.reduce((acc, l) => acc + (Number(l.totalStudySec) || 0), 0);

    const { problemRows, repeatSummary } = this._buildProblemHistoryStats(logs);

    return {
      totalAttempts,
      uniqueQuestions: uniqueQuestionIds.size,
      totalQuestions,
      questionCoverageRate: calcRate1(uniqueQuestionIds.size, totalQuestions),
      uniqueTemplates: uniqueTemplateIds.size,
      totalTemplates,
      templateCoverageRate: calcRate1(uniqueTemplateIds.size, totalTemplates),
      byCompany,
      byChapter,
      totalSolveSec,
      totalReviewSec,
      totalStudySec,
      problemRows,
      repeatSummary,
    };
  },

  getOverallAnalytics(counts = {}) {
    const se = this.getSeisanhyoAnalytics(counts.seisanTotal || DEFAULT_SEISANHYO_TOTAL);
    const sh = this.getShiwakeAnalytics(counts.shiwakeTotal || null);
    const ke = this.getKeieiAnalytics(
      counts.keieiQuestions || DEFAULT_KEIEI_TOTAL,
      counts.keieiTemplates || DEFAULT_KEIEI_TEMPLATES
    );
    return {
      seisanhyo: se,
      shiwake: sh,
      keiei: ke,
      totalAttempts: se.totalAttempts + sh.totalAttempts + ke.totalAttempts,
      totalSolveSec: se.totalSolveSec + sh.totalSolveSec + ke.totalSolveSec,
      totalReviewSec: se.totalReviewSec + sh.totalReviewSec + ke.totalReviewSec,
      totalStudySec: se.totalStudySec + sh.totalStudySec + ke.totalStudySec,
    };
  },

  /* =========================================================
     報告用テキスト・CSVエクスポート（T検定・回帰分析対応）
     ========================================================= */
  buildAnalyticsReportText(counts = {}) {
    const all = this.getOverallAnalytics(counts);
    const { shiwake: sh, seisanhyo: se, keiei: ke } = all;
    const lines = [
      "【OZAWA SEMINAR 学習記録サマリー】",
      `■ 全体累計`,
      `・総回答問題数：${all.totalAttempts}問`,
      `・累積学習時間：${this.formatDuration(all.totalStudySec)}（解答 ${this.formatDuration(all.totalSolveSec)} ＋ 解説確認 ${this.formatDuration(all.totalReviewSec)}）`,
      "",
      `■ 日商簿記3級｜仕訳演習`,
      `・延べ回答数：${sh.totalAttempts}問`,
      `・網羅率：${sh.uniqueSolved} / ${sh.totalProblems}問（${sh.coverageRate.toFixed(1)}%）`,
      `・累積学習時間：${this.formatDuration(sh.totalStudySec)}`,
      "",
      `■ 日商簿記3級｜精算表演習`,
      `・延べ回答数：${se.totalAttempts}問`,
      `・網羅率：${se.uniqueSolved} / ${se.totalProblems}問（${se.coverageRate.toFixed(1)}%）`,
      `・合格済み（70%以上）：${se.passedCount} / ${se.totalProblems}問`,
      `・累積学習時間：${this.formatDuration(se.totalStudySec)}`,
    ];
    if (se.repeatSummary.repeatCount > 0) {
      const rs = se.repeatSummary;
      const sign = rs.avgPointDiff >= 0 ? "+" : "";
      lines.push(
        `・反復演習の伸び（${rs.repeatCount}問）：初回平均 ${rs.avgFirstRate}% → 最新平均 ${rs.avgLatestRate}%（${sign}${rs.avgPointDiff}pt）`
      );
    }
    lines.push(
      "",
      `■ 経営分析演習`,
      `・延べ回答数：${ke.totalAttempts}問`,
      `・設問テーマ網羅率：${ke.uniqueTemplates} / ${ke.totalTemplates}テーマ（${ke.templateCoverageRate.toFixed(1)}%）`,
      `・企業×設問 網羅率：${ke.uniqueQuestions} / ${ke.totalQuestions}問（${ke.questionCoverageRate.toFixed(1)}%）`,
      `・累積学習時間：${this.formatDuration(ke.totalStudySec)}`
    );
    return lines.join("\n");
  },

  buildDetailedLogsCsv() {
    const logs = this.getStudyLogs().sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const headers = [
      "log_id",
      "timestamp",
      "domain",
      "subdomain",
      "company_name",
      "chapter_no",
      "chapter_name",
      "problem_id",
      "template_id",
      "problem_title",
      "attempt_no",
      "score",
      "max_score",
      "accuracy_rate",
      "solve_sec",
      "review_sec",
      "total_study_sec",
      "review_completed",
    ];
    const rows = [headers.join(",")];
    logs.forEach((l) => {
      rows.push(
        [
          l.logId,
          l.timestamp,
          l.domain,
          l.subdomain,
          l.companyName,
          l.chapterNo,
          l.chapterName,
          l.problemId,
          l.templateId,
          l.problemTitle,
          l.attemptNo,
          l.score,
          l.maxScore,
          l.accuracyRate,
          l.solveSec,
          l.reviewSec,
          l.totalStudySec,
          l.reviewCompleted ? 1 : 0,
        ]
          .map(csvEscape)
          .join(",")
      );
    });
    return "\uFEFF" + rows.join("\r\n");
  },

  buildGrowthSummaryCsv(counts = {}) {
    const all = this.getOverallAnalytics(counts);
    const headers = [
      "subdomain",
      "problem_id",
      "problem_title",
      "attempt_count",
      "first_accuracy_rate",
      "latest_accuracy_rate",
      "best_accuracy_rate",
      "rate_point_diff",
      "rate_growth_pct",
      "first_solve_sec",
      "latest_solve_sec",
      "solve_time_diff_sec",
      "total_study_sec",
    ];
    const rows = [headers.join(",")];
    ["shiwake", "seisanhyo", "keiei"].forEach((sub) => {
      all[sub].problemRows.forEach((r) => {
        rows.push(
          [
            sub,
            r.problemId,
            r.problemTitle,
            r.attemptCount,
            r.firstRate,
            r.latestRate,
            r.bestRate,
            r.ratePointDiff,
            r.rateGrowthPct,
            r.firstSolveSec,
            r.latestSolveSec,
            r.timeDiffSec,
            r.totalStudySec,
          ]
            .map(csvEscape)
            .join(",")
        );
      });
    });
    return "\uFEFF" + rows.join("\r\n");
  },

  /* =========================================================
     PC ⇄ スマホ 学習記録連携（重複排除マージ同期）
     ========================================================= */
  exportSyncPayload() {
    return {
      v: 1,
      exportedAt: new Date().toISOString(),
      logs: this.getStudyLogs(),
      seisanhyo: this.getSeisanhyoProgress(),
      shiwake: this._getRawShiwakeStore(),
    };
  },

  exportSyncCode() {
    const json = JSON.stringify(this.exportSyncPayload());
    return "OZAWA_SYNC_V1:" + utf8ToBase64(json);
  },

  /**
   * 同期コードまたはJSON文字列を読み込み、既存データと重複排除マージ（合算）する
   */
  importAndMergeSyncData(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) throw new Error("同期コードが空です。");

    let payload;
    if (trimmed.startsWith("OZAWA_SYNC_V1:")) {
      const b64 = trimmed.slice("OZAWA_SYNC_V1:".length).trim();
      payload = JSON.parse(base64ToUtf8(b64));
    } else if (trimmed.startsWith("{")) {
      payload = JSON.parse(trimmed);
    } else {
      throw new Error("同期コードの形式が正しくありません。");
    }

    if (!payload || typeof payload !== "object") {
      throw new Error("読み込めないデータ形式です。");
    }

    // 1. Merge detailed logs by logId (deduplicated)
    const currentLogs = this.getStudyLogs();
    const logMap = new Map();
    currentLogs.forEach((l) => {
      if (l && l.logId) logMap.set(l.logId, l);
    });

    let addedLogs = 0;
    const incomingLogs = Array.isArray(payload.logs) ? payload.logs : [];
    incomingLogs.forEach((l) => {
      if (!l || !l.logId) return;
      if (!logMap.has(l.logId)) {
        logMap.set(l.logId, l);
        addedLogs += 1;
      } else {
        // 既存ログより復習時間が確定していれば更新
        const ex = logMap.get(l.logId);
        if (!ex.reviewCompleted && l.reviewCompleted) {
          logMap.set(l.logId, l);
        }
      }
    });

    const mergedLogs = Array.from(logMap.values()).sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    // Re-number attemptNo cleanly per (subdomain, problemId)
    const attemptCounter = new Map();
    mergedLogs.forEach((l) => {
      const k = `${l.subdomain}::${l.problemId}`;
      const n = (attemptCounter.get(k) || 0) + 1;
      attemptCounter.set(k, n);
      l.attemptNo = n;
    });
    this._saveStudyLogs(mergedLogs);

    // 2. Rebuild / merge seisanhyo progress from mergedLogs + legacy progress
    const curSeisan = this.getSeisanhyoProgress();
    const incSeisan = payload.seisanhyo && typeof payload.seisanhyo === "object" ? payload.seisanhyo : {};
    const mergedSeisan = { ...curSeisan };

    Object.entries(incSeisan).forEach(([pid, rec]) => {
      if (!mergedSeisan[pid]) {
        mergedSeisan[pid] = rec;
      } else {
        const a = mergedSeisan[pid];
        if ((rec.bestRate || 0) > (a.bestRate || 0)) {
          mergedSeisan[pid] = { ...a, bestScore: rec.bestScore, bestTotal: rec.bestTotal, bestRate: rec.bestRate, bestTimeSec: rec.bestTimeSec, passed: rec.bestRate >= PASS_RATE, perfect: rec.bestRate === 100 };
        }
      }
    });

    // Reconcile seisanhyo progress accurately from mergedLogs wherever logs exist
    const seisanLogsByPid = new Map();
    mergedLogs
      .filter((l) => l.subdomain === "seisanhyo")
      .forEach((l) => {
        if (!seisanLogsByPid.has(l.problemId)) seisanLogsByPid.set(l.problemId, []);
        seisanLogsByPid.get(l.problemId).push(l);
      });

    seisanLogsByPid.forEach((list, pid) => {
      let best = list[0];
      list.forEach((l) => {
        const lRate = Math.round(Number(l.accuracyRate) || 0);
        const bRate = Math.round(Number(best.accuracyRate) || 0);
        if (
          lRate > bRate ||
          (lRate === bRate && (l.score || 0) > (best.score || 0)) ||
          (lRate === bRate && (l.score || 0) === (best.score || 0) && (l.solveSec || 0) < (best.solveSec || 0))
        ) {
          best = l;
        }
      });
      const last = list[list.length - 1];
      const bestRateInt = Math.round(Number(best.accuracyRate) || 0);
      const lastRateInt = Math.round(Number(last.accuracyRate) || 0);
      const prevLegacy = mergedSeisan[pid];
      mergedSeisan[pid] = {
        bestScore: best.score,
        bestTotal: best.maxScore,
        bestRate: bestRateInt,
        bestTimeSec: best.solveSec,
        lastScore: last.score,
        lastTotal: last.maxScore,
        lastRate: lastRateInt,
        lastTimeSec: last.solveSec,
        attempts: Math.max(list.length, prevLegacy ? prevLegacy.attempts || 0 : 0),
        passed: bestRateInt >= PASS_RATE,
        perfect: bestRateInt === 100,
      };
    });
    try {
      localStorage.setItem(SEISANHYO_PROGRESS_KEY, JSON.stringify(mergedSeisan));
    } catch {}

    // 3. Rebuild / merge shiwake summary from mergedLogs + incoming store
    const curSh = this._getRawShiwakeStore();
    const incSh = payload.shiwake && typeof payload.shiwake === "object" ? payload.shiwake : null;
    const shLogs = mergedLogs.filter((l) => l.subdomain === "shiwake");
    if (shLogs.length > 0) {
      const rebuilt = {
        totalAttempts: shLogs.length,
        totalProblems: Math.max(curSh.totalProblems || DEFAULT_SHIWAKE_TOTAL, incSh ? incSh.totalProblems || 0 : 0),
        solvedProblems: {},
        chapters: {},
      };
      shLogs.forEach((l) => {
        const pid = l.problemId;
        const p = rebuilt.solvedProblems[pid] || { attempts: 0, correct: 0, chapterNo: l.chapterNo };
        p.attempts += 1;
        if (l.score === 1) p.correct += 1;
        rebuilt.solvedProblems[pid] = p;
        if (l.chapterNo) {
          const ch = rebuilt.chapters[l.chapterNo] || {
            chapterNo: l.chapterNo,
            chapterName: l.chapterName || `第${l.chapterNo}章`,
            attempts: 0,
            uniqueIds: [],
          };
          ch.attempts += 1;
          if (!ch.uniqueIds.includes(pid)) ch.uniqueIds.push(pid);
          rebuilt.chapters[l.chapterNo] = ch;
        }
      });
      this._saveRawShiwakeStore(rebuilt);
    }

    return { addedLogs, totalLogs: mergedLogs.length };
  },

  /* =========================================================
     数値整形・小澤先生メンターユーティリティ
     ========================================================= */
  formatScoreLabel(score, total, rate) {
    return `${score}/${total}点(${rate}%)`;
  },

  formatNumber(num) {
    if (num === null || num === undefined || num === "") return "";
    const n = Number(num);
    if (Number.isNaN(n)) return "";
    return n.toLocaleString("ja-JP");
  },

  formatCurrencyInput(raw) {
    if (!raw) return "";
    let s = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    s = s.replace(/[ー−－‐―]/g, "-");
    const isNeg = s.trim().startsWith("-");
    let digits = s.replace(/[^0-9]/g, "");
    if (!digits) return isNeg ? "-" : "";
    if (digits.length > 12) digits = digits.slice(0, 12);
    digits = digits.replace(/^0+(?=\d)/, "");
    const withComma = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return isNeg ? `-${withComma}` : withComma;
  },

  /**
   * 小数・マイナス対応の入力整形（経営分析用）
   */
  formatDecimalInput(raw) {
    if (!raw) return "";
    let s = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    s = s.replace(/[ー−－‐―]/g, "-").replace(/[．。]/g, ".").replace(/[,，\s]/g, "");
    const isNeg = s.startsWith("-");
    s = s.replace(/[^0-9.]/g, "");
    const parts = s.split(".");
    let clean = parts[0];
    if (parts.length > 1) {
      clean += "." + parts.slice(1).join("");
    }
    return (isNeg ? "-" : "") + clean;
  },

  updateInputFontScale(inputEl) {
    const len = inputEl.value.length;
    inputEl.classList.toggle("is-long", len >= 8 && len <= 10);
    inputEl.classList.toggle("is-xlong", len >= 11);
  },

  applyCurrencyFormatWithCaret(inputEl) {
    const oldVal = inputEl.value;
    const selStart = inputEl.selectionStart ?? oldVal.length;
    const rightPart = oldVal.slice(selStart);
    const digitsRight = (rightPart.replace(/[０-９]/g, "0").match(/[0-9]/g) || []).length;

    const formatted = this.formatCurrencyInput(oldVal);
    if (formatted !== oldVal) {
      inputEl.value = formatted;
      let newPos = formatted.length;
      if (digitsRight > 0) {
        let seen = 0;
        for (let i = formatted.length - 1; i >= 0; i--) {
          if (/[0-9]/.test(formatted[i])) {
            seen++;
            if (seen === digitsRight) {
              newPos = i;
              break;
            }
          }
        }
      }
      try {
        inputEl.setSelectionRange(newPos, newPos);
      } catch {}
    }
    this.updateInputFontScale(inputEl);
  },

  parseCurrencyInput(raw) {
    if (!raw) return null;
    const cleaned = String(raw).replace(/,/g, "").trim();
    if (cleaned === "" || cleaned === "-") return null;
    const n = Number(cleaned);
    return Number.isNaN(n) ? null : n;
  },

  setOzawaAvatar(imgEl, mood = "default") {
    if (!imgEl) return;
    const safeMood = OZAWA_IMG_PATHS[mood] ? mood : "default";
    imgEl.onerror = () => {
      imgEl.onerror = null;
      imgEl.src = buildMissingImagePlaceholder(safeMood);
    };
    imgEl.src = OZAWA_IMG_PATHS[safeMood];
  },

  getOzawaGradeFeedback(rate) {
    if (rate === 100) {
      return {
        passed: true,
        judgeLabel: "満点合格！",
        mood: "laugh",
        text: "満点だ！素晴らしいね。仕訳から精算表への転記まで完璧に理解できているよ。事後テストもこの調子でいこう！",
      };
    }
    if (rate >= PASS_RATE) {
      return {
        passed: true,
        judgeLabel: "合格（70%以上）",
        mood: "default",
        text: "合格ライン突破だね！あとは赤いマスの決算整理仕訳と途中式を確認して、次は満点を目指してみよう。",
      };
    }
    return {
      passed: false,
      judgeLabel: "不合格（合格ライン 70%）",
      mood: "angry",
      text: "70%に届かなかったね…。焦らず下の決算整理仕訳を1つずつ見直して、借方・貸方の流れを整理してからリベンジだ！",
    };
  },
};
