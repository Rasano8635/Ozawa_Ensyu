/**
 * OZAWA SEMINAR 学習支援アプリ 共通処理 (v6)
 * - 精算表・仕訳それぞれの学習計測（延べ回答問題数・ユニーク網羅数・網羅率）
 *   ※問題表示のみではカウントせず、回答送信（採点）時に＋1カウント
 * - 学習成績（過去最高得点＋その時の時間／前回の得点＋前回時間・70%合格判定）
 * - ○○分○○秒タイマー表記フォーマッタ
 * - IME安全・カーソル位置維持の自動カンマ整形＆文字数自動スケール
 * - 小澤先生メンター（100%=笑顔 / 70%以上=普通の顔 / 70%未満=怒り顔）
 */

// 本番30問移行に伴い新キーを使用（仮データ2問時代のテスト記録と混ざるのを防止）
const SEISANHYO_PROGRESS_KEY = "ozawa_seminar_seisanhyo_prod_v1";
const SHIWAKE_ANALYTICS_KEY = "ozawa_seminar_shiwake_analytics_v1";
const PASS_RATE = 70;
const DEFAULT_SEISANHYO_TOTAL = 30;
const DEFAULT_SHIWAKE_TOTAL = 300;

const OZAWA_IMG_PATHS = {
  default: "./picture/ozawasensei/ozawa_default.png",
  laugh: "./picture/ozawasensei/ozawa_laugh.png",
  angry: "./picture/ozawasensei/ozawa_angry.png",
};

function buildMissingImagePlaceholder(mood) {
  const fileMap = {
    default: "ozawa_default.png",
    laugh: "ozawa_laugh.png",
    angry: "ozawa_angry.png",
  };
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

window.AppCommon = {
  PASS_RATE,
  DEFAULT_SEISANHYO_TOTAL,
  DEFAULT_SHIWAKE_TOTAL,

  formatDuration(totalSeconds) {
    if (totalSeconds === null || totalSeconds === undefined || Number.isNaN(Number(totalSeconds))) {
      return "--分--秒";
    }
    const sec = Math.max(0, Math.floor(Number(totalSeconds)));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}分${String(s).padStart(2, "0")}秒`;
  },

  /* =========================================================
     精算表の記録・分析データ（回答送信＝採点時に＋1カウント）
     ========================================================= */
  getSeisanhyoProgress() {
    try {
      return JSON.parse(localStorage.getItem(SEISANHYO_PROGRESS_KEY) || "{}");
    } catch {
      return {};
    }
  },

  saveSeisanhyoResult(problemId, correctCount, totalCount, elapsedSec) {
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

    progress[problemId] = {
      bestScore,
      bestTotal,
      bestRate,
      bestTimeSec,
      lastScore: correctCount,
      lastTotal: totalCount,
      lastRate: rate,
      lastTimeSec: elapsedSec,
      attempts: (prev ? prev.attempts : 0) + 1,
      passed: bestRate >= PASS_RATE,
      perfect: bestRate === 100,
    };

    try {
      localStorage.setItem(SEISANHYO_PROGRESS_KEY, JSON.stringify(progress));
    } catch {
      // ignore storage quota errors
    }
    return progress[problemId];
  },

  getSeisanhyoAnalytics(totalProblems = DEFAULT_SEISANHYO_TOTAL) {
    const progress = this.getSeisanhyoProgress();
    const entries = Object.values(progress);
    const totalAttempts = entries.reduce((acc, rec) => acc + (Number(rec.attempts) || 0), 0);
    const uniqueSolved = entries.filter((rec) => (Number(rec.attempts) || 0) > 0).length;
    const passedCount = entries.filter((rec) => rec && rec.bestRate >= PASS_RATE).length;
    const denom = totalProblems > 0 ? totalProblems : DEFAULT_SEISANHYO_TOTAL;
    return {
      totalAttempts,
      uniqueSolved,
      totalProblems: denom,
      coverageRate: calcRate1(uniqueSolved, denom),
      passedCount,
    };
  },

  /* =========================================================
     仕訳の記録・分析データ（回答送信時に＋1カウント）
     ※仕訳モジュール統合時に recordShiwakeAnswer() を呼ぶだけで自動連携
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
    return {
      totalAttempts: 0,
      totalProblems: DEFAULT_SHIWAKE_TOTAL,
      solvedProblems: {},
      chapters: {},
    };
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
   * 仕訳問題で「回答送信」したタイミングで1回呼び出す（表示のみ・スキップでは呼ばない）
   * @param {string} problemId - 問題ID（例: "CH04_001"）
   * @param {number|string} [chapterNo] - 章番号（例: 4）
   * @param {string} [chapterName] - 章名称（例: "第4章 商品売買"）
   * @param {boolean} [isCorrect] - 正誤
   */
  recordShiwakeAnswer(problemId, chapterNo = "", chapterName = "", isCorrect = false) {
    if (!problemId) return;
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
  },

  getShiwakeAnalytics(overrideTotal = null) {
    const store = this._getRawShiwakeStore();
    const totalProblems = overrideTotal && overrideTotal > 0 ? overrideTotal : store.totalProblems || DEFAULT_SHIWAKE_TOTAL;
    const uniqueSolved = Object.keys(store.solvedProblems).length;
    const byChapter = Object.values(store.chapters)
      .map((ch) => ({
        chapterNo: ch.chapterNo,
        chapterName: ch.chapterName,
        attempts: Number(ch.attempts) || 0,
        uniqueSolved: Array.isArray(ch.uniqueIds) ? ch.uniqueIds.length : 0,
      }))
      .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo));

    return {
      totalAttempts: store.totalAttempts,
      uniqueSolved,
      totalProblems,
      coverageRate: calcRate1(uniqueSolved, totalProblems),
      byChapter,
    };
  },

  buildAnalyticsReportText(seisanTotal = DEFAULT_SEISANHYO_TOTAL, shiwakeTotal = null) {
    const sh = this.getShiwakeAnalytics(shiwakeTotal);
    const se = this.getSeisanhyoAnalytics(seisanTotal);
    const lines = [
      "【簿記3級演習アプリ 学習記録】",
      `■ 仕訳演習`,
      `・延べ回答問題数：${sh.totalAttempts}問`,
      `・網羅問題数（網羅率）：${sh.uniqueSolved} / ${sh.totalProblems}問（${sh.coverageRate.toFixed(1)}%）`,
      `■ 精算表演習`,
      `・延べ回答問題数：${se.totalAttempts}問`,
      `・網羅問題数（網羅率）：${se.uniqueSolved} / ${se.totalProblems}問（${se.coverageRate.toFixed(1)}%）`,
      `・合格済み（70%以上）：${se.passedCount} / ${se.totalProblems}問`,
    ];
    if (sh.byChapter.length > 0) {
      lines.push("■ 仕訳 章別内訳（延べ／網羅）");
      sh.byChapter.forEach((ch) => {
        lines.push(`・${ch.chapterName}：延べ${ch.attempts}問（網羅${ch.uniqueSolved}問）`);
      });
    }
    return lines.join("\n");
  },

  /* =========================================================
     表示・金額整形・小澤先生メンターユーティリティ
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
      } catch {
        // ignore
      }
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
