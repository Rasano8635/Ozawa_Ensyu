/**
 * OZAWA SEMINAR 学習支援アプリ 共通基盤 (v14)
 * - 単一定義テーブル（APP_CONFIG）による仕様一元管理
 * - 30秒無操作で「引かずにそのまま止める」アクティブタイマー（30秒以降の非アクティブ時間は計測しない）
 *   ※confirmダイアログ一時停止保護、裏タブ復帰時の誤解除防止、冪等stop()対応
 * - 有効解答数（仕訳換算）：仕訳(全入力&5秒以上=1)／精算表(全入力&60秒以上=決算整理数7〜12)
 * - 経営分析：未入力送信は記録除外、網羅率は168問基準メイン＋42テーマ基準併記
 * - 伸び率（初回→最新・最高正答率保持）：簿記3級は有効試行のみから算出（無効試行は除外）
 * - PC⇄スマホ同期：gzip圧縮V2Z（ミリ秒・userAnswer保持）＋同期生成フォールバック（iOS Safari対応）＋厳密検証
 * - 入力保護：精算表カンマ越えBackspace/Delete対応、Safari IME Enter誤発火防止、小数表示正規化
 */

const APP_CONFIG = Object.freeze({
  // 本番運用用クリーンキー（12/18以降の本番計測用）
  KEYS: Object.freeze({
    SEISANHYO_PROGRESS: "ozawa_seminar_seisanhyo_final_v1",
    SHIWAKE_ANALYTICS: "ozawa_seminar_shiwake_final_v1",
    STUDY_LOGS: "ozawa_seminar_study_logs_final_v1",
  }),
  // 仕訳データ統合後に true へ切り替える
  ENABLE_SHIWAKE_DATA_FETCH: true,
  // 合格基準（厳密70.0%以上）
  PASS_RATE: 70,
  // 30秒無操作で停止（方針①-B：無操作30秒分は減算せず、その時点で停止）
  IDLE_TIMEOUT_MS: 30000,
  IDLE_ROLLBACK: false,
  PAUSE_GRACE_MS: 800,
  // 有効解答の最低解答時間（秒）
  VALID_MIN_SEC: Object.freeze({
    shiwake: 5,
    seisanhyo: 60,
  }),
  // 方針②-2：経営分析は未入力送信を記録から除外
  KEIEI_EXCLUDE_UNFILLED: true,
  // 方針④-2：簿記3級の初回・最新・最高・伸び率は有効試行のみで算出
  GROWTH_VALID_ONLY: true,
  // 方針⑤：経営分析の網羅率は168問基準をメイン（42テーマも併記）
  KEIEI_PRIMARY_COVERAGE: "questions",
  // デフォルト問題数
  DEFAULTS: Object.freeze({
    SEISANHYO_TOTAL: 30,
    SHIWAKE_TOTAL: 300,
    KEIEI_TOTAL: 168,
    KEIEI_TEMPLATES: 42,
  }),
});

const SEISANHYO_PROGRESS_KEY = APP_CONFIG.KEYS.SEISANHYO_PROGRESS;
const SHIWAKE_ANALYTICS_KEY = APP_CONFIG.KEYS.SHIWAKE_ANALYTICS;
const STUDY_LOGS_KEY = APP_CONFIG.KEYS.STUDY_LOGS;

const PASS_RATE = APP_CONFIG.PASS_RATE;
const IDLE_TIMEOUT_MS = APP_CONFIG.IDLE_TIMEOUT_MS;
const PAUSE_GRACE_MS = APP_CONFIG.PAUSE_GRACE_MS;
const VALID_MIN_SEC = APP_CONFIG.VALID_MIN_SEC;
const ENABLE_SHIWAKE_DATA_FETCH = APP_CONFIG.ENABLE_SHIWAKE_DATA_FETCH;

const DEFAULT_SEISANHYO_TOTAL = APP_CONFIG.DEFAULTS.SEISANHYO_TOTAL;
const DEFAULT_SHIWAKE_TOTAL = APP_CONFIG.DEFAULTS.SHIWAKE_TOTAL;
const DEFAULT_KEIEI_TOTAL = APP_CONFIG.DEFAULTS.KEIEI_TOTAL;
const DEFAULT_KEIEI_TEMPLATES = APP_CONFIG.DEFAULTS.KEIEI_TEMPLATES;

const COMPANY_ORDER = { enomoto: 1, tsuruha: 2, nichicon: 3, thomson: 4 };
const VALID_SUBDOMAINS = new Set(["seisanhyo", "shiwake", "keiei"]);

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

/**
 * 厳密な合格判定（70.0%以上のみ合格：整数交差積で浮動小数誤差ゼロ）
 */
function isPassScore(correctCount, totalCount) {
  const c = Number(correctCount) || 0;
  const t = Number(totalCount) || 0;
  return t > 0 && c * 100 >= t * PASS_RATE;
}

/**
 * 正答率算出（小数第1位：70%未満が四捨五入で70.0%に見えないよう保護）
 */
function calcScoreRate(numerator, denominator) {
  const num = Number(numerator) || 0;
  const den = Number(denominator) || 0;
  if (den <= 0) return 0;
  let r = Math.round((num / den) * 1000) / 10;
  if (num * 100 < den * PASS_RATE && r >= PASS_RATE) {
    r = PASS_RATE - 0.1;
  }
  if (num < den && r >= 100) {
    r = 99.9;
  }
  return r;
}

/**
 * 網羅率算出（小数第1位：合格ライン補正を掛けない純粋比率・上限100.0%）
 */
function calcCoverageRate(uniqueCount, totalCount) {
  const u = Math.max(0, Number(uniqueCount) || 0);
  const t = Number(totalCount) || 0;
  if (t <= 0) return 0;
  const capped = Math.min(u, t);
  return Math.round((capped / t) * 1000) / 10;
}

/**
 * 純粋な小数第1位パーセンテージ算出（仕訳セッション正答率など合格ライン補正不要の箇所用）
 */
function calcPureRate1(numerator, denominator) {
  const num = Number(numerator) || 0;
  const den = Number(denominator) || 0;
  if (den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function formatRateText(rate) {
  if (rate === null || rate === undefined || Number.isNaN(Number(rate))) return "—";
  const r = Math.round(Number(rate) * 10) / 10;
  return Number.isInteger(r) ? `${r}%` : `${r.toFixed(1)}%`;
}

function safeTimeMs(ts) {
  if (typeof ts === "number" && Number.isFinite(ts)) return ts;
  const t = new Date(ts).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * ログの時系列ソート比較関数（同一秒・同一ミリ秒時は logId で決定論的にタイブレーク）
 */
function extractLogIdMs(logId) {
  const m = /^L_(\d+)_/.exec(String(logId || ""));
  return m ? Number(m[1]) : 0;
}

function compareLogsChrono(a, b) {
  const diff = safeTimeMs(a.timestamp) - safeTimeMs(b.timestamp);
  if (diff !== 0) return diff;
  const msDiff = extractLogIdMs(a.logId) - extractLogIdMs(b.logId);
  if (msDiff !== 0) return msDiff;
  return String(a.logId || "").localeCompare(String(b.logId || ""));
}

/**
 * 日本標準時（JST +09:00）ISO-8601 形式へフォーマット
 */
function formatJstIso(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}` +
    `T${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}:${pad(jst.getUTCSeconds())}+09:00`
  );
}

/**
 * ファイル名用の日本標準時日付（YYYY-MM-DD）
 */
function getJstDateStamp(input = new Date()) {
  const iso = formatJstIso(input);
  return iso ? iso.slice(0, 10) : "0000-00-00";
}

function genLogId() {
  return `L_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const cleaned = String(b64 || "").replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64u) {
  let s = String(b64u || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4 !== 0) s += "=";
  return base64ToBytes(s);
}

function utf8ToBase64Url(str) {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64UrlToUtf8(b64u) {
  return new TextDecoder().decode(base64UrlToBytes(b64u));
}

function base64ToUtf8(b64) {
  return new TextDecoder().decode(base64ToBytes(b64));
}

async function gzipString(str) {
  const bytes = new TextEncoder().encode(str);
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function gunzipToString(bytes) {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new TextDecoder().decode(buf);
}

function csvEscape(val) {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

let storageWarningShown = false;
function showStorageWarning(msg) {
  if (storageWarningShown || typeof document === "undefined" || !document.body) return;
  storageWarningShown = true;
  const bar = document.createElement("div");
  bar.className = "storage-warn-banner";
  bar.setAttribute("role", "alert");
  bar.textContent =
    msg ||
    "⚠ このブラウザ環境では学習記録を保存できません。シークレットモードやアプリ内ブラウザを避け、通常のChrome／Safariで開いてください。";
  const header = document.querySelector(".site-header, .shiwake-header");
  if (header && header.parentNode) {
    header.parentNode.insertBefore(bar, header.nextSibling);
  } else {
    document.body.prepend(bar);
  }
}

function isStorageAvailable() {
  try {
    const k = "__ozawa_storage_test__";
    localStorage.setItem(k, "1");
    const ok = localStorage.getItem(k) === "1";
    localStorage.removeItem(k);
    return ok;
  } catch {
    return false;
  }
}

function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    showStorageWarning(
      "⚠ ブラウザの保存領域への書き込みに失敗しました。学習記録が保存できないため、通常のChrome／Safariで空き容量を確認してください。"
    );
    return false;
  }
}

function initCommonEnvironment() {
  if (typeof document === "undefined") return;
  const header = document.querySelector(".site-header, .shiwake-header");
  let lastSyncedH = -1;
  const syncHeaderHeight = () => {
    if (!header) return;
    const raw = Math.ceil(header.getBoundingClientRect().height);
    const clamped = Math.max(48, Math.min(180, raw));
    if (clamped !== lastSyncedH) {
      lastSyncedH = clamped;
      document.documentElement.style.setProperty("--sticky-top", `${clamped}px`);
    }
  };
  syncHeaderHeight();
  window.addEventListener("resize", syncHeaderHeight, { passive: true });
  if (header && typeof ResizeObserver !== "undefined") {
    try {
      const ro = new ResizeObserver(syncHeaderHeight);
      ro.observe(header);
    } catch {}
  }

  if (!isStorageAvailable()) {
    showStorageWarning();
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initCommonEnvironment);
  } else {
    initCommonEnvironment();
  }
}

window.AppCommon = {
  APP_CONFIG,
  PASS_RATE,
  IDLE_TIMEOUT_MS,
  VALID_MIN_SEC,
  ENABLE_SHIWAKE_DATA_FETCH,
  DEFAULT_SEISANHYO_TOTAL,
  DEFAULT_SHIWAKE_TOTAL,
  DEFAULT_KEIEI_TOTAL,
  DEFAULT_KEIEI_TEMPLATES,

  isPassScore,
  calcRate1: calcScoreRate,
  calcScoreRate,
  calcCoverageRate,
  calcPureRate1,
  formatRateText,
  formatJstIso,
  getJstDateStamp,
  isStorageAvailable,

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
     30秒無操作で「引かずにそのまま止める」アクティブタイマー (v12)
     - 方針①-B準拠：30秒無操作に到達した時点でその秒数のまま停止（30秒以降の非アクティブ時間は計測しない）
     - confirm()ダイアログ用の suspendForDialog() / resumeFromDialog() 搭載
     - 裏タブ復帰時に無操作停止(idle)を勝手に解除しない
     - 冪等な stop()（二重呼び出しでも確定秒数を保持）
     ========================================================= */
  createActiveTimer({
    idleMs = IDLE_TIMEOUT_MS,
    rollbackOnIdle = APP_CONFIG.IDLE_ROLLBACK,
    onChange,
    onAutosave,
    autosaveSec = 5,
  } = {}) {
    let running = false;
    let paused = false;
    let pauseReason = ""; // "" | "idle" | "hidden" | "dialog"
    let pausedAt = 0;
    let wasPausedBeforeDialog = false;
    let prevReasonBeforeDialog = "";
    let accumulatedMs = 0;
    let idleAccumulatedMs = 0;
    let lastTickAt = 0;
    let lastActivityAt = 0;
    let lastMouseX = null;
    let lastMouseY = null;
    let lastAutosavedSec = 0;
    let intervalId = null;
    let listenersAttached = false;

    const notify = () => {
      if (typeof onChange === "function") {
        onChange({
          sec: Math.floor(accumulatedMs / 1000),
          running,
          paused: running && paused && pauseReason !== "dialog",
          reason: pauseReason,
        });
      }
    };

    const advanceBeforeAction = (now) => {
      if (!running || paused || document.hidden) return;
      if (now - lastActivityAt >= idleMs) {
        if (rollbackOnIdle) {
          accumulatedMs = Math.max(0, accumulatedMs - idleAccumulatedMs);
        }
        idleAccumulatedMs = 0;
        lastTickAt = now;
        return;
      }
      const delta = Math.max(0, Math.min(now - lastTickAt, 1200));
      accumulatedMs += delta;
      lastTickAt = now;
    };

    const handleActivity = (e) => {
      if (!running || document.hidden || pauseReason === "dialog") return;
      const now = Date.now();
      const evType = e ? e.type : "";

      if (evType === "mousemove") {
        const cx = e.clientX;
        const cy = e.clientY;
        if (lastMouseX === null || lastMouseY === null) {
          lastMouseX = cx;
          lastMouseY = cy;
          return;
        }
        const dist = Math.hypot(cx - lastMouseX, cy - lastMouseY);
        const threshold = paused ? 25 : 12;
        if (dist < threshold) return;
        lastMouseX = cx;
        lastMouseY = cy;
        if (paused && now - pausedAt < PAUSE_GRACE_MS) return;
      } else if (evType === "touchmove") {
        if (paused && now - pausedAt < PAUSE_GRACE_MS) return;
      }

      if (!paused) {
        advanceBeforeAction(now);
      } else {
        paused = false;
        pauseReason = "";
        lastTickAt = now;
      }
      lastActivityAt = now;
      idleAccumulatedMs = 0;
      notify();
    };

    const handleVisibility = () => {
      if (!running || pauseReason === "dialog") return;
      const now = Date.now();
      if (document.hidden) {
        if (!paused) {
          advanceBeforeAction(now);
          paused = true;
          pauseReason = "hidden";
          pausedAt = now;
          idleAccumulatedMs = 0;
          if (typeof onAutosave === "function") {
            onAutosave(Math.floor(accumulatedMs / 1000), false);
          }
          notify();
        }
      } else {
        // 無操作停止中(idle)に別タブから戻った場合は勝手に再開しない
        if (paused && pauseReason === "hidden") {
          lastActivityAt = now;
          lastTickAt = now;
          idleAccumulatedMs = 0;
          lastMouseX = null;
          lastMouseY = null;
          paused = false;
          pauseReason = "";
          notify();
        } else {
          lastTickAt = now;
          lastMouseX = null;
          lastMouseY = null;
        }
      }
    };

    const ACTIVITY_EVENTS = [
      "pointerdown",
      "keydown",
      "input",
      "wheel",
      "touchstart",
      "touchmove",
      "mousemove",
    ];

    const attach = () => {
      if (listenersAttached) return;
      listenersAttached = true;
      ACTIVITY_EVENTS.forEach((ev) => {
        window.addEventListener(ev, handleActivity, { passive: true, capture: true });
      });
      document.addEventListener("visibilitychange", handleVisibility);
    };

    const detach = () => {
      if (!listenersAttached) return;
      listenersAttached = false;
      ACTIVITY_EVENTS.forEach((ev) => {
        window.removeEventListener(ev, handleActivity, { capture: true });
      });
      document.removeEventListener("visibilitychange", handleVisibility);
    };

    const tick = () => {
      if (!running) return;
      const now = Date.now();
      if (pauseReason === "dialog") {
        lastTickAt = now;
        return;
      }

      if (document.hidden) {
        if (!paused) {
          paused = true;
          pauseReason = "hidden";
          pausedAt = now;
          idleAccumulatedMs = 0;
          if (typeof onAutosave === "function") {
            onAutosave(Math.floor(accumulatedMs / 1000), false);
          }
          notify();
        }
        lastTickAt = now;
        return;
      }

      if (now - lastActivityAt >= idleMs) {
        if (!paused) {
          if (rollbackOnIdle) {
            accumulatedMs = Math.max(0, accumulatedMs - idleAccumulatedMs);
          }
          idleAccumulatedMs = 0;
          paused = true;
          pauseReason = "idle";
          pausedAt = now;
          lastMouseX = null;
          lastMouseY = null;
          const stoppedSec = Math.floor(accumulatedMs / 1000);
          lastAutosavedSec = stoppedSec;
          if (typeof onAutosave === "function") {
            onAutosave(stoppedSec, rollbackOnIdle);
          }
          notify();
        }
        lastTickAt = now;
        return;
      }

      if (!paused) {
        const delta = Math.max(0, Math.min(now - lastTickAt, 1200));
        accumulatedMs += delta;
        idleAccumulatedMs += delta;
        lastTickAt = now;
        const curSec = Math.floor(accumulatedMs / 1000);
        if (typeof onAutosave === "function" && curSec - lastAutosavedSec >= autosaveSec) {
          lastAutosavedSec = curSec;
          onAutosave(curSec, false);
        }
        notify();
      } else {
        lastTickAt = now;
      }
    };

    return {
      start(resetTime = true) {
        if (resetTime) {
          accumulatedMs = 0;
          lastAutosavedSec = 0;
        }
        const now = Date.now();
        running = true;
        paused = false;
        pauseReason = "";
        pausedAt = 0;
        wasPausedBeforeDialog = false;
        prevReasonBeforeDialog = "";
        idleAccumulatedMs = 0;
        lastActivityAt = now;
        lastTickAt = now;
        lastMouseX = null;
        lastMouseY = null;
        attach();
        if (intervalId !== null) clearInterval(intervalId);
        intervalId = setInterval(tick, 500);
        notify();
      },
      suspendForDialog() {
        if (!running) return;
        const now = Date.now();
        if (!paused) advanceBeforeAction(now);
        wasPausedBeforeDialog = paused;
        prevReasonBeforeDialog = pauseReason;
        paused = true;
        pauseReason = "dialog";
        lastTickAt = now;
      },
      resumeFromDialog(forceActive = true) {
        if (!running || pauseReason !== "dialog") return;
        const now = Date.now();
        lastTickAt = now;
        lastMouseX = null;
        lastMouseY = null;
        if (forceActive) {
          paused = false;
          pauseReason = "";
          lastActivityAt = now;
          idleAccumulatedMs = 0;
        } else {
          paused = wasPausedBeforeDialog;
          pauseReason = prevReasonBeforeDialog;
        }
        notify();
      },
      resume() {
        if (!running || document.hidden) return;
        const now = Date.now();
        lastActivityAt = now;
        lastTickAt = now;
        idleAccumulatedMs = 0;
        lastMouseX = null;
        lastMouseY = null;
        if (paused) {
          paused = false;
          pauseReason = "";
          notify();
        }
      },
      markActive() {
        this.resume();
      },
      getEffectiveSeconds() {
        if (!running || paused || document.hidden) {
          return Math.floor(accumulatedMs / 1000);
        }
        const now = Date.now();
        if (now - lastActivityAt >= idleMs) {
          const ms = rollbackOnIdle ? Math.max(0, accumulatedMs - idleAccumulatedMs) : accumulatedMs;
          return Math.floor(ms / 1000);
        }
        const delta = Math.max(0, Math.min(now - lastTickAt, 1200));
        return Math.floor((accumulatedMs + delta) / 1000);
      },
      stop() {
        if (!running) {
          return Math.floor(accumulatedMs / 1000);
        }
        if (!paused && !document.hidden) {
          advanceBeforeAction(Date.now());
        }
        idleAccumulatedMs = 0;
        running = false;
        paused = false;
        pauseReason = "";
        if (intervalId !== null) {
          clearInterval(intervalId);
          intervalId = null;
        }
        detach();
        notify();
        return Math.floor(accumulatedMs / 1000);
      },
      getSeconds() {
        return Math.floor(accumulatedMs / 1000);
      },
      isPaused() {
        return running && paused && pauseReason !== "dialog";
      },
      isRunning() {
        return running;
      },
      destroy() {
        this.stop();
      },
    };
  },

  /* =========================================================
     有効解答数（仕訳換算）の判定ロジック
     - 仕訳：全入力完了 ＆ 5秒以上 ＝ 1
     - 精算表：全採点マス入力完了 ＆ 60秒以上 ＝ 決算整理仕訳数(7〜12)
     - 経営分析：効果検証対象外（仕訳換算には含めない）
     ========================================================= */
  evaluateValidAnswer(subdomain, allFieldsFilled, solveSec, adjustmentCount = 1) {
    const sec = Math.max(0, Math.floor(Number(solveSec) || 0));
    const filled = Boolean(allFieldsFilled);

    if (subdomain === "shiwake") {
      const minSec = VALID_MIN_SEC.shiwake;
      const reasons = [];
      if (!filled) reasons.push("未入力欄あり");
      if (sec < minSec) reasons.push(`解答時間${minSec}秒未満`);
      const isValid = filled && sec >= minSec;
      return {
        isValid,
        validJournalEquiv: isValid ? 1 : 0,
        adjustmentCount: 1,
        reasons,
      };
    }

    if (subdomain === "seisanhyo") {
      const minSec = VALID_MIN_SEC.seisanhyo;
      const adjCnt = Math.max(1, Math.floor(Number(adjustmentCount) || 10));
      const reasons = [];
      if (!filled) reasons.push("未入力マスあり");
      if (sec < minSec) reasons.push("解答時間1分未満");
      const isValid = filled && sec >= minSec;
      return {
        isValid,
        validJournalEquiv: isValid ? adjCnt : 0,
        adjustmentCount: adjCnt,
        reasons,
      };
    }

    return {
      isValid: false,
      validJournalEquiv: 0,
      adjustmentCount: 0,
      reasons: [],
    };
  },

  /* =========================================================
     統一詳細ログ（1行＝1回答送信試行・JSTタイムスタンプ）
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
    return safeSetItem(STUDY_LOGS_KEY, JSON.stringify(logs));
  },

  appendStudyLog(entry) {
    const logs = this.getStudyLogs();
    const prevCount = logs.filter(
      (l) => l.subdomain === entry.subdomain && l.problemId === entry.problemId
    ).length;

    const solveSec = Math.max(0, Math.floor(Number(entry.solveSec) || 0));
    const reviewSec = Math.max(0, Math.floor(Number(entry.reviewSec) || 0));
    const allFieldsFilled = entry.allFieldsFilled !== undefined ? Boolean(entry.allFieldsFilled) : true;
    const evalRes = this.evaluateValidAnswer(
      entry.subdomain,
      allFieldsFilled,
      solveSec,
      entry.adjustmentCount
    );

    const record = {
      logId: entry.logId || genLogId(),
      timestamp: entry.timestamp || formatJstIso(new Date()),
      domain: entry.domain || (entry.subdomain === "keiei" ? "keiei" : "boki3"),
      subdomain: entry.subdomain,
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
      allFieldsFilled,
      adjustmentCount: evalRes.adjustmentCount,
      isValidAnswer: evalRes.isValid,
      validJournalEquiv: evalRes.validJournalEquiv,
      invalidReasons: evalRes.reasons,
    };

    logs.push(record);
    const saved = this._saveStudyLogs(logs);
    return { record, saved };
  },

  updateStudyReviewSec(logId, reviewSec, isRollback = false) {
    if (!logId) return null;
    const logs = this.getStudyLogs();
    const target = logs.find((l) => l.logId === logId);
    if (!target || target.reviewCompleted) return null;
    const incoming = Math.max(0, Math.floor(Number(reviewSec) || 0));
    const rSec = isRollback ? incoming : Math.max(Number(target.reviewSec) || 0, incoming);
    target.reviewSec = rSec;
    target.totalStudySec = (Number(target.solveSec) || 0) + rSec;
    this._saveStudyLogs(logs);
    return target;
  },

  finishStudyReview(logId, reviewSec) {
    if (!logId) return null;
    const logs = this.getStudyLogs();
    const target = logs.find((l) => l.logId === logId);
    if (!target || target.reviewCompleted) return target || null;
    const incoming = Math.max(0, Math.floor(Number(reviewSec) || 0));
    const rSec = APP_CONFIG.IDLE_ROLLBACK ? incoming : Math.max(Number(target.reviewSec) || 0, incoming);
    target.reviewSec = rSec;
    target.totalStudySec = (Number(target.solveSec) || 0) + rSec;
    target.reviewCompleted = true;
    this._saveStudyLogs(logs);
    return target;
  },

  /* =========================================================
     精算表の記録（詳細ログを先に保存して整合性を担保）
     ========================================================= */
  getSeisanhyoProgress() {
    try {
      return JSON.parse(localStorage.getItem(SEISANHYO_PROGRESS_KEY) || "{}");
    } catch {
      return {};
    }
  },

  saveSeisanhyoResult(problemId, problemTitle, correctCount, totalCount, elapsedSec, opts = {}) {
    const progress = this.getSeisanhyoProgress();
    const rate = calcScoreRate(correctCount, totalCount);
    const prev = progress[problemId];

    let bestScore = correctCount;
    let bestTotal = totalCount;
    let bestRate = rate;
    let bestTimeSec = elapsedSec;

    if (prev && prev.bestRate !== undefined) {
      const prevRatio = prev.bestTotal > 0 ? prev.bestScore / prev.bestTotal : (Number(prev.bestRate) || 0) / 100;
      const curRatio = totalCount > 0 ? correctCount / totalCount : 0;
      const EPS = 1e-9;

      if (prevRatio > curRatio + EPS) {
        bestScore = prev.bestScore;
        bestTotal = prev.bestTotal;
        bestRate = prev.bestTotal > 0 ? calcScoreRate(prev.bestScore, prev.bestTotal) : prev.bestRate;
        bestTimeSec = prev.bestTimeSec ?? null;
      } else if (Math.abs(prevRatio - curRatio) <= EPS) {
        if (prev.bestTimeSec !== null && prev.bestTimeSec !== undefined && prev.bestTimeSec < elapsedSec) {
          bestTimeSec = prev.bestTimeSec;
        }
      }
    }

    const attempts = (prev ? Number(prev.attempts) || 0 : 0) + 1;
    const passed = bestTotal > 0 ? isPassScore(bestScore, bestTotal) : bestRate >= PASS_RATE;
    const perfect = bestTotal > 0 ? bestScore === bestTotal : bestRate === 100;

    // 1. 先に詳細ログへ書き込み（容量超過時の不整合を防止）
    const { record: log, saved } = this.appendStudyLog({
      domain: "boki3",
      subdomain: "seisanhyo",
      problemId,
      problemTitle: problemTitle || problemId,
      attemptNo: attempts,
      score: correctCount,
      maxScore: totalCount,
      accuracyRate: rate,
      solveSec: elapsedSec,
      reviewSec: 0,
      reviewCompleted: false,
      allFieldsFilled: opts.allFieldsFilled !== undefined ? opts.allFieldsFilled : true,
      adjustmentCount: opts.adjustmentCount || 10,
    });

    const nextProgressRec = {
      bestScore,
      bestTotal,
      bestRate,
      bestTimeSec,
      lastScore: correctCount,
      lastTotal: totalCount,
      lastRate: rate,
      lastTimeSec: elapsedSec,
      attempts,
      passed,
      perfect,
    };

    if (saved) {
      progress[problemId] = nextProgressRec;
      safeSetItem(SEISANHYO_PROGRESS_KEY, JSON.stringify(progress));
    }

    return { record: nextProgressRec, logId: saved ? log.logId : null, log };
  },

  /* =========================================================
     仕訳の記録（詳細ログ先書き・仕訳統合用インターフェース）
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
    return safeSetItem(SHIWAKE_ANALYTICS_KEY, JSON.stringify(store));
  },

  setShiwakeTotalCount(totalCount) {
    const n = Number(totalCount);
    if (!n || n <= 0) return;
    const store = this._getRawShiwakeStore();
    store.totalProblems = n;
    this._saveRawShiwakeStore(store);
  },

  recordShiwakeAnswer(problemId, chapterNo = "", chapterName = "", isCorrect = false, solveSec = 0, allFieldsFilled = true, problemTitle = "") {
    if (!problemId) return { logId: null, log: null };
    const store = this._getRawShiwakeStore();
    const pid = String(problemId);
    const prev = store.solvedProblems[pid] || { attempts: 0, correct: 0 };
    const nextAttempt = (Number(prev.attempts) || 0) + 1;

    const { record: log, saved } = this.appendStudyLog({
      domain: "boki3",
      subdomain: "shiwake",
      chapterNo,
      chapterName: chapterName || (chapterNo ? `第${chapterNo}章` : ""),
      problemId: pid,
      problemTitle: problemTitle || pid,
      attemptNo: nextAttempt,
      score: isCorrect ? 1 : 0,
      maxScore: 1,
      accuracyRate: isCorrect ? 100 : 0,
      solveSec,
      reviewSec: 0,
      reviewCompleted: false,
      allFieldsFilled,
      adjustmentCount: 1,
    });

    if (!saved) return { logId: null, log };

    store.totalAttempts += 1;
    prev.attempts = nextAttempt;
    if (isCorrect) prev.correct = (Number(prev.correct) || 0) + 1;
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
    return { logId: log.logId, log };
  },

  /* =========================================================
     経営分析の記録（方針②-2：未入力送信は記録から除外）
     ========================================================= */
  recordKeieiAnswer({ uid, qid, companyId, companyName, chapterNo, chapterName, label, solveSec, userAnswer }) {
    const trimmedAns = String(userAnswer || "").trim();
    if (APP_CONFIG.KEIEI_EXCLUDE_UNFILLED && trimmedAns === "") {
      return null;
    }
    const { record: log, saved } = this.appendStudyLog({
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
      userAnswer: trimmedAns,
      allFieldsFilled: trimmedAns !== "",
      adjustmentCount: 0,
    });
    return saved ? log.logId : null;
  },

  /* =========================================================
     集計・伸び率・有効解答数（仕訳換算）計算エンジン
     - 方針④-1：主指標は「初回→最新」、最高正答率も保持
     - 方針④-2：簿記3級（精算表・仕訳）の初回・最新・最高・伸び率は有効試行のみ対象
     ========================================================= */
  _resolveLogValidEquiv(log) {
    const evalRes = this.evaluateValidAnswer(
      log.subdomain,
      log.allFieldsFilled !== undefined ? log.allFieldsFilled : true,
      log.solveSec,
      log.adjustmentCount || (log.subdomain === "seisanhyo" ? 10 : log.subdomain === "shiwake" ? 1 : 0)
    );
    return { isValid: evalRes.isValid, equiv: evalRes.validJournalEquiv };
  },

  _buildProblemHistoryStats(logsForSubdomain, subdomain) {
    const byProb = new Map();
    const sorted = [...logsForSubdomain].sort(compareLogsChrono);
    const filterValidOnly = APP_CONFIG.GROWTH_VALID_ONLY && (subdomain === "seisanhyo" || subdomain === "shiwake");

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
    let growthPctCount = 0;
    let sumGrowthPct = 0;
    let repeatTimeCount = 0;
    let sumFirstSec = 0;
    let sumLatestSec = 0;

    byProb.forEach((item) => {
      const list = item.attempts;
      let validAttemptCount = 0;
      let validJournalEquiv = 0;
      const validList = [];

      list.forEach((x) => {
        const v = this._resolveLogValidEquiv(x);
        if (v.isValid) {
          validAttemptCount += 1;
          validList.push(x);
        }
        validJournalEquiv += v.equiv;
      });

      // 伸び率・初回・最新・最高の対象リスト（簿記3級は有効試行のみ／経営分析は全記録対象）
      const targetList = filterValidOnly ? validList : list;

      let firstRate = null;
      let latestRate = null;
      let bestRate = null;
      let ratePointDiff = null;
      let rateGrowthPct = null;
      let firstSolveSec = null;
      let latestSolveSec = null;
      let timeDiffSec = null;

      if (targetList.length >= 1) {
        const first = targetList[0];
        const latest = targetList[targetList.length - 1];
        const hasRate = first.accuracyRate !== null && first.accuracyRate !== undefined;

        firstSolveSec = first.solveSec;
        latestSolveSec = latest.solveSec;

        if (hasRate) {
          firstRate = first.accuracyRate;
          latestRate = latest.accuracyRate;
          bestRate = Math.max(...targetList.map((x) => Number(x.accuracyRate) || 0));
          if (targetList.length >= 2) {
            ratePointDiff = Math.round((latestRate - firstRate) * 10) / 10;
            rateGrowthPct =
              firstRate > 0 ? Math.round(((latestRate - firstRate) / firstRate) * 1000) / 10 : null;
            repeatCount += 1;
            sumFirstRate += firstRate;
            sumLatestRate += latestRate;
            sumBestRate += bestRate;
            if (rateGrowthPct !== null) {
              growthPctCount += 1;
              sumGrowthPct += rateGrowthPct;
            }
          }
        }

        if (targetList.length >= 2) {
          timeDiffSec = latestSolveSec - firstSolveSec;
          repeatTimeCount += 1;
          sumFirstSec += firstSolveSec;
          sumLatestSec += latestSolveSec;
        }
      }

      const totalStudySec = list.reduce((acc, x) => acc + (Number(x.totalStudySec) || 0), 0);
      const totalSolveSec = list.reduce((acc, x) => acc + (Number(x.solveSec) || 0), 0);
      const totalReviewSec = list.reduce((acc, x) => acc + (Number(x.reviewSec) || 0), 0);

      rows.push({
        ...item,
        attemptCount: list.length,
        validAttemptCount,
        validJournalEquiv,
        firstRate,
        latestRate,
        bestRate,
        ratePointDiff,
        rateGrowthPct,
        firstSolveSec,
        latestSolveSec,
        timeDiffSec,
        totalSolveSec,
        totalReviewSec,
        totalStudySec,
      });
    });

    rows.sort((a, b) => a.problemId.localeCompare(b.problemId, "ja", { numeric: true }));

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
        avgGrowthPct: growthPctCount ? Math.round((sumGrowthPct / growthPctCount) * 10) / 10 : null,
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
    const denom = totalProblems > 0 ? totalProblems : DEFAULT_SEISANHYO_TOTAL;
    const uniqueSolved = Math.min(uniqueSet.size, denom);

    const rawPassed = entries.filter((rec) => {
      if (!rec) return false;
      if (rec.bestTotal > 0) return isPassScore(rec.bestScore, rec.bestTotal);
      return Number(rec.bestRate) >= PASS_RATE;
    }).length;
    const passedCount = Math.min(rawPassed, uniqueSolved, denom);

    const totalSolveSec = logs.reduce((acc, l) => acc + (Number(l.solveSec) || 0), 0);
    const totalReviewSec = logs.reduce((acc, l) => acc + (Number(l.reviewSec) || 0), 0);
    const totalStudySec = logs.reduce((acc, l) => acc + (Number(l.totalStudySec) || 0), 0);

    let validCount = 0;
    let validJournalEquiv = 0;
    const validLogs = [];
    logs.forEach((l) => {
      const v = this._resolveLogValidEquiv(l);
      if (v.isValid) {
        validCount += 1;
        validLogs.push(l);
      }
      validJournalEquiv += v.equiv;
    });

    const avgRate = validLogs.length
      ? Math.round((validLogs.reduce((acc, l) => acc + (Number(l.accuracyRate) || 0), 0) / validLogs.length) * 10) / 10
      : null;

    const { problemRows, repeatSummary } = this._buildProblemHistoryStats(logs, "seisanhyo");

    return {
      totalAttempts,
      validCount,
      validJournalEquiv,
      uniqueSolved,
      totalProblems: denom,
      coverageRate: calcCoverageRate(uniqueSolved, denom),
      passedCount,
      avgRate,
      totalSolveSec,
      totalReviewSec,
      totalStudySec,
      problemRows,
      repeatSummary,
    };
  },

  getShiwakeAnalytics(overrideTotal = null, chapterTotalsMap = null) {
    const store = this._getRawShiwakeStore();
    const logs = this.getStudyLogs().filter((l) => l.subdomain === "shiwake");
    const totalProblems =
      overrideTotal && overrideTotal > 0 ? overrideTotal : store.totalProblems || DEFAULT_SHIWAKE_TOTAL;

    const uniqueSet = new Set([...Object.keys(store.solvedProblems), ...logs.map((l) => l.problemId)]);
    const uniqueSolved = Math.min(uniqueSet.size, totalProblems);
    const totalAttempts = Math.max(store.totalAttempts, logs.length);

    // 詳細ログを単一正本として章別内訳を集計（ログ空の旧環境のみ store.chapters にフォールバック）
    let byChapter = [];
    if (logs.length > 0) {
      const chMap = new Map();
      logs.forEach((l) => {
        const chKey = l.chapterNo !== undefined && l.chapterNo !== null && String(l.chapterNo) !== ""
          ? String(l.chapterNo)
          : "0";
        if (!chMap.has(chKey)) {
          chMap.set(chKey, {
            chapterNo: chKey,
            chapterName: l.chapterName || `第${chKey}章`,
            attempts: 0,
            validCount: 0,
            uniqueSet: new Set(),
            studySec: 0,
          });
        }
        const obj = chMap.get(chKey);
        if (l.chapterName) obj.chapterName = l.chapterName;
        obj.attempts += 1;
        if (this._resolveLogValidEquiv(l).isValid) obj.validCount += 1;
        obj.uniqueSet.add(l.problemId);
        obj.studySec += Number(l.totalStudySec) || 0;
      });
      byChapter = Array.from(chMap.values())
        .map((x) => {
          const chTotal = chapterTotalsMap && chapterTotalsMap[x.chapterNo] ? Number(chapterTotalsMap[x.chapterNo]) : null;
          return {
            chapterNo: x.chapterNo,
            chapterName: x.chapterName,
            attempts: x.attempts,
            validCount: x.validCount,
            uniqueSolved: chTotal ? Math.min(x.uniqueSet.size, chTotal) : x.uniqueSet.size,
            totalInChapter: chTotal,
            studySec: x.studySec,
          };
        })
        .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo));
    } else {
      byChapter = Object.values(store.chapters)
        .map((ch) => {
          const chTotal = chapterTotalsMap && chapterTotalsMap[ch.chapterNo] ? Number(chapterTotalsMap[ch.chapterNo]) : null;
          const u = Array.isArray(ch.uniqueIds) ? ch.uniqueIds.length : 0;
          return {
            chapterNo: ch.chapterNo,
            chapterName: ch.chapterName,
            attempts: Number(ch.attempts) || 0,
            validCount: 0,
            uniqueSolved: chTotal ? Math.min(u, chTotal) : u,
            totalInChapter: chTotal,
            studySec: 0,
          };
        })
        .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo));
    }

    const totalSolveSec = logs.reduce((acc, l) => acc + (Number(l.solveSec) || 0), 0);
    const totalReviewSec = logs.reduce((acc, l) => acc + (Number(l.reviewSec) || 0), 0);
    const totalStudySec = logs.reduce((acc, l) => acc + (Number(l.totalStudySec) || 0), 0);

    let validCount = 0;
    let validJournalEquiv = 0;
    const validLogs = [];
    logs.forEach((l) => {
      const v = this._resolveLogValidEquiv(l);
      if (v.isValid) {
        validCount += 1;
        validLogs.push(l);
      }
      validJournalEquiv += v.equiv;
    });

    const avgRate = validLogs.length
      ? Math.round((validLogs.reduce((acc, l) => acc + (Number(l.accuracyRate) || 0), 0) / validLogs.length) * 10) / 10
      : null;

    const { problemRows, repeatSummary } = this._buildProblemHistoryStats(logs, "shiwake");

    return {
      totalAttempts,
      validCount,
      validJournalEquiv,
      uniqueSolved,
      totalProblems,
      coverageRate: calcCoverageRate(uniqueSolved, totalProblems),
      byChapter,
      avgRate,
      totalSolveSec,
      totalReviewSec,
      totalStudySec,
      problemRows,
      repeatSummary,
    };
  },

  getKeieiAnalytics(totalQuestions = DEFAULT_KEIEI_TOTAL, totalTemplates = DEFAULT_KEIEI_TEMPLATES, companyTotalsMap = null) {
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
          uniqueQuestions: new Set(),
          studySec: 0,
        });
      }
      const chObj = byChapterMap.get(chKey);
      chObj.attempts += 1;
      if (l.templateId) chObj.uniqueTemplates.add(l.templateId);
      chObj.uniqueQuestions.add(l.problemId);
      chObj.studySec += Number(l.totalStudySec) || 0;
    });

    const perCompDefault = totalTemplates || DEFAULT_KEIEI_TEMPLATES;
    const byCompany = Array.from(byCompanyMap.values())
      .map((x) => {
        const compTot = companyTotalsMap && companyTotalsMap[x.companyId]
          ? Number(companyTotalsMap[x.companyId])
          : perCompDefault;
        return {
          companyId: x.companyId,
          companyName: x.companyName,
          attempts: x.attempts,
          uniqueSolved: Math.min(x.uniqueSet.size, compTot),
          totalInCompany: compTot,
          studySec: x.studySec,
        };
      })
      .sort((a, b) => (COMPANY_ORDER[a.companyId] || 99) - (COMPANY_ORDER[b.companyId] || 99));

    const byChapter = Array.from(byChapterMap.values())
      .map((x) => ({
        chapterNo: x.chapterNo,
        chapterName: x.chapterName,
        attempts: x.attempts,
        uniqueTemplates: x.uniqueTemplates.size,
        uniqueQuestions: x.uniqueQuestions.size,
        studySec: x.studySec,
      }))
      .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo));

    const totalSolveSec = logs.reduce((acc, l) => acc + (Number(l.solveSec) || 0), 0);
    const totalReviewSec = logs.reduce((acc, l) => acc + (Number(l.reviewSec) || 0), 0);
    const totalStudySec = logs.reduce((acc, l) => acc + (Number(l.totalStudySec) || 0), 0);

    const { problemRows, repeatSummary } = this._buildProblemHistoryStats(logs, "keiei");

    const uniqueQuestions = Math.min(uniqueQuestionIds.size, totalQuestions);
    const uniqueTemplates = Math.min(uniqueTemplateIds.size, totalTemplates);

    return {
      totalAttempts,
      uniqueQuestions,
      totalQuestions,
      questionCoverageRate: calcCoverageRate(uniqueQuestions, totalQuestions),
      uniqueTemplates,
      totalTemplates,
      templateCoverageRate: calcCoverageRate(uniqueTemplates, totalTemplates),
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
    const sh = this.getShiwakeAnalytics(counts.shiwakeTotal || null, counts.shiwakeChapterTotals || null);
    const ke = this.getKeieiAnalytics(
      counts.keieiQuestions || DEFAULT_KEIEI_TOTAL,
      counts.keieiTemplates || DEFAULT_KEIEI_TEMPLATES,
      counts.keieiCompanyTotals || null
    );
    return {
      seisanhyo: se,
      shiwake: sh,
      keiei: ke,
      totalAttempts: se.totalAttempts + sh.totalAttempts + ke.totalAttempts,
      totalValidJournalEquiv: se.validJournalEquiv + sh.validJournalEquiv,
      totalSolveSec: se.totalSolveSec + sh.totalSolveSec + ke.totalSolveSec,
      totalReviewSec: se.totalReviewSec + sh.totalReviewSec + ke.totalReviewSec,
      totalStudySec: se.totalStudySec + sh.totalStudySec + ke.totalStudySec,
    };
  },

  /* =========================================================
     報告用テキスト・CSVエクスポート（JST +09:00・168問基準メイン）
     ========================================================= */
  buildAnalyticsReportText(counts = {}) {
    const all = this.getOverallAnalytics(counts);
    const { shiwake: sh, seisanhyo: se, keiei: ke } = all;
    const lines = [
      "【OZAWA SEMINAR 学習記録サマリー】",
      `■ 全体累計`,
      `・有効解答数（仕訳換算・簿記3級計）：${all.totalValidJournalEquiv}（仕訳 ${sh.validJournalEquiv} ＋ 精算表 ${se.validJournalEquiv}）`,
      `・総回答問題数：${all.totalAttempts}問`,
      `・累積学習時間（30秒無操作停止）：${this.formatDuration(all.totalStudySec)}（解答 ${this.formatDuration(all.totalSolveSec)} ＋ 解説確認 ${this.formatDuration(all.totalReviewSec)}）`,
      "",
      `■ 日商簿記3級｜仕訳演習`,
      `・有効解答数（仕訳換算）：${sh.validJournalEquiv}（有効 ${sh.validCount}回 ／ 全入力＆5秒以上）`,
      `・延べ回答数：${sh.totalAttempts}問`,
      `・網羅率：${sh.uniqueSolved} / ${sh.totalProblems}問（${sh.coverageRate.toFixed(1)}%）`,
      `・累積学習時間：${this.formatDuration(sh.totalStudySec)}`,
    ];
    if (sh.repeatSummary.repeatCount > 0) {
      const rs = sh.repeatSummary;
      const sign = rs.avgPointDiff >= 0 ? "+" : "";
      lines.push(
        `・反復演習の伸び（有効2回以上 ${rs.repeatCount}問）：初回 ${formatRateText(rs.avgFirstRate)} → 最新 ${formatRateText(rs.avgLatestRate)}（${sign}${rs.avgPointDiff}pt）`
      );
    }
    lines.push(
      "",
      `■ 日商簿記3級｜精算表演習`,
      `・有効解答数（仕訳換算）：${se.validJournalEquiv}（有効 ${se.validCount}回 ／ 全入力＆1分以上）`,
      `・延べ回答数：${se.totalAttempts}問`,
      `・網羅率：${se.uniqueSolved} / ${se.totalProblems}問（${se.coverageRate.toFixed(1)}%）`,
      `・合格済み（70%以上）：${se.passedCount} / ${se.totalProblems}問`,
      `・累積学習時間：${this.formatDuration(se.totalStudySec)}`
    );
    if (se.repeatSummary.repeatCount > 0) {
      const rs = se.repeatSummary;
      const sign = rs.avgPointDiff >= 0 ? "+" : "";
      lines.push(
        `・反復演習の伸び（有効2回以上 ${rs.repeatCount}問）：初回 ${formatRateText(rs.avgFirstRate)} → 最新 ${formatRateText(rs.avgLatestRate)}（${sign}${rs.avgPointDiff}pt ／ 最高平均 ${formatRateText(rs.avgBestRate)}）`
      );
    }
    lines.push(
      "",
      `■ 経営分析演習`,
      `・延べ回答数：${ke.totalAttempts}問（未入力送信は除外）`,
      `・網羅率（全168問基準）：${ke.uniqueQuestions} / ${ke.totalQuestions}問（${ke.questionCoverageRate.toFixed(1)}%）`,
      `・設問テーマ網羅率（42テーマ基準）：${ke.uniqueTemplates} / ${ke.totalTemplates}テーマ（${ke.templateCoverageRate.toFixed(1)}%）`,
      `・累積学習時間：${this.formatDuration(ke.totalStudySec)}`
    );
    return lines.join("\n");
  },

  buildDetailedLogsCsv() {
    const logs = this.getStudyLogs().sort(compareLogsChrono);
    const headers = [
      "log_id",
      "timestamp_jst",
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
      "all_fields_filled",
      "adjustment_count",
      "is_valid_answer",
      "valid_journal_equiv",
      "solve_sec",
      "review_sec",
      "total_study_sec",
      "review_completed",
    ];
    const rows = [headers.join(",")];
    logs.forEach((l) => {
      const v = this._resolveLogValidEquiv(l);
      rows.push(
        [
          l.logId,
          formatJstIso(l.timestamp),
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
          l.allFieldsFilled !== undefined ? (l.allFieldsFilled ? 1 : 0) : 1,
          l.adjustmentCount !== undefined ? l.adjustmentCount : "",
          v.isValid ? 1 : 0,
          v.equiv,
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
      "valid_attempt_count",
      "valid_journal_equiv",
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
            r.validAttemptCount,
            r.validJournalEquiv,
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
     PC ⇄ スマホ 学習記録連携（ミリ秒・userAnswer保持 V2Z ＋ 同期生成フォールバック）
     ========================================================= */
  exportSyncPayload() {
    return {
      v: 1,
      exportedAt: formatJstIso(new Date()),
      logs: this.getStudyLogs(),
      seisanhyo: this.getSeisanhyoProgress(),
      shiwake: this._getRawShiwakeStore(),
    };
  },

  _buildCompactSyncV2() {
    const logs = this.getStudyLogs();
    const shStore = this._getRawShiwakeStore();
    const seProg = this.getSeisanhyoProgress();
    const loggedSePids = new Set(logs.filter((l) => l.subdomain === "seisanhyo").map((l) => l.problemId));
    const legacySe = {};
    Object.entries(seProg).forEach(([pid, rec]) => {
      if (!loggedSePids.has(pid)) legacySe[pid] = rec;
    });

    const subMap = { seisanhyo: "s", shiwake: "w", keiei: "k" };
    // タイムスタンプ(t[1]・同秒時はlogIdのミリ秒で順序維持)＋userAnswer(t[20])を保持
    const compactLogs = logs.map((l) => [
      l.logId,
      safeTimeMs(l.timestamp),
      subMap[l.subdomain] || "s",
      l.companyId || "",
      l.companyName || "",
      l.chapterNo || "",
      l.chapterName || "",
      l.problemId || "",
      l.templateId || "",
      l.problemTitle || "",
      l.score,
      l.maxScore,
      l.accuracyRate,
      Math.max(0, Math.floor(Number(l.solveSec) || 0)),
      Math.max(0, Math.floor(Number(l.reviewSec) || 0)),
      l.reviewCompleted ? 1 : 0,
      l.allFieldsFilled !== undefined ? (l.allFieldsFilled ? 1 : 0) : 1,
      Number(l.adjustmentCount) || 0,
      l.isValidAnswer ? 1 : 0,
      Number(l.validJournalEquiv) || 0,
      l.userAnswer || "",
    ]);

    const out = { v: 2, ms: 1, l: compactLogs };
    if (shStore.totalProblems && shStore.totalProblems !== DEFAULT_SHIWAKE_TOTAL) {
      out.wt = shStore.totalProblems;
    }
    if (Object.keys(legacySe).length > 0) {
      out.ls = legacySe;
    }
    return out;
  },

  _expandCompactSyncV2(obj) {
    const revSub = { s: "seisanhyo", w: "shiwake", k: "keiei" };
    const isMs = Boolean(obj.ms);
    const logs = (Array.isArray(obj.l) ? obj.l : [])
      .filter((t) => Array.isArray(t) && t.length >= 15)
      .map((t) => {
        const sub = revSub[t[2]] || "";
        const rawTs = Number(t[1]) || 0;
        const tsMs = isMs || rawTs > 1e11 ? rawTs : rawTs * 1000;
        const solveSec = Math.max(0, Math.floor(Number(t[13]) || 0));
        const reviewSec = Math.max(0, Math.floor(Number(t[14]) || 0));
        const allFieldsFilled = t[16] !== undefined ? Boolean(t[16]) : true;
        const adjCnt = Number(t[17]) || (sub === "seisanhyo" ? 10 : sub === "shiwake" ? 1 : 0);
        const evalRes = this.evaluateValidAnswer(sub, allFieldsFilled, solveSec, adjCnt);
        return {
          logId: String(t[0] || ""),
          timestamp: formatJstIso(new Date(tsMs)),
          domain: sub === "keiei" ? "keiei" : "boki3",
          subdomain: sub,
          companyId: String(t[3] || ""),
          companyName: String(t[4] || ""),
          chapterNo: String(t[5] || ""),
          chapterName: String(t[6] || ""),
          problemId: String(t[7] || ""),
          templateId: String(t[8] || ""),
          problemTitle: String(t[9] || t[7] || ""),
          attemptNo: 1,
          score: t[10] === null || t[10] === undefined ? null : Number(t[10]),
          maxScore: t[11] === null || t[11] === undefined ? null : Number(t[11]),
          accuracyRate: t[12] === null || t[12] === undefined ? null : Number(t[12]),
          solveSec,
          reviewSec,
          totalStudySec: solveSec + reviewSec,
          reviewCompleted: Boolean(t[15]),
          userAnswer: t[20] !== undefined ? String(t[20] || "") : "",
          allFieldsFilled,
          adjustmentCount: evalRes.adjustmentCount,
          isValidAnswer: evalRes.isValid,
          validJournalEquiv: evalRes.validJournalEquiv,
          invalidReasons: evalRes.reasons,
        };
      });

    return {
      v: 2,
      logs,
      seisanhyo: obj.ls && typeof obj.ls === "object" ? obj.ls : {},
      shiwake: obj.wt ? { totalProblems: Number(obj.wt) } : null,
    };
  },

  /**
   * 同期的に非圧縮コンパクトV2コードを生成（iOS Safariクリック内フォールバック用）
   */
  exportSyncCodeSync() {
    const compactJson = JSON.stringify(this._buildCompactSyncV2());
    return "OZAWA_SYNC_V2:" + utf8ToBase64Url(compactJson);
  },

  async exportSyncCode() {
    const compactJson = JSON.stringify(this._buildCompactSyncV2());
    if (typeof CompressionStream !== "undefined") {
      try {
        const gz = await gzipString(compactJson);
        return "OZAWA_SYNC_V2Z:" + bytesToBase64Url(gz);
      } catch {}
    }
    return "OZAWA_SYNC_V2:" + utf8ToBase64Url(compactJson);
  },

  _sanitizeIncomingLog(raw) {
    if (!raw || typeof raw !== "object") return null;
    const logId = String(raw.logId || "").trim();
    const subdomain = String(raw.subdomain || "").trim();
    const problemId = String(raw.problemId || "").trim();
    if (!logId || !VALID_SUBDOMAINS.has(subdomain) || !problemId) return null;

    const solveSec = Math.max(0, Math.floor(Number(raw.solveSec) || 0));
    const reviewSec = Math.max(0, Math.floor(Number(raw.reviewSec) || 0));
    const allFieldsFilled = raw.allFieldsFilled !== undefined ? Boolean(raw.allFieldsFilled) : true;
    const adjCnt = Number(raw.adjustmentCount) || (subdomain === "seisanhyo" ? 10 : subdomain === "shiwake" ? 1 : 0);
    // 常に現行ルールで有効解答・仕訳換算を再計算し、改ざん・旧ルール混在を防ぐ
    const evalRes = this.evaluateValidAnswer(subdomain, allFieldsFilled, solveSec, adjCnt);

    const tsMs = safeTimeMs(raw.timestamp);
    return {
      logId,
      timestamp: tsMs > 0 ? formatJstIso(new Date(tsMs)) : formatJstIso(new Date()),
      domain: subdomain === "keiei" ? "keiei" : "boki3",
      subdomain,
      companyId: String(raw.companyId || ""),
      companyName: String(raw.companyName || ""),
      chapterNo: raw.chapterNo !== undefined && raw.chapterNo !== null ? String(raw.chapterNo) : "",
      chapterName: String(raw.chapterName || ""),
      problemId,
      templateId: String(raw.templateId || ""),
      problemTitle: String(raw.problemTitle || problemId),
      attemptNo: Math.max(1, Math.floor(Number(raw.attemptNo) || 1)),
      score: raw.score === null || raw.score === undefined || Number.isNaN(Number(raw.score)) ? null : Number(raw.score),
      maxScore: raw.maxScore === null || raw.maxScore === undefined || Number.isNaN(Number(raw.maxScore)) ? null : Number(raw.maxScore),
      accuracyRate: raw.accuracyRate === null || raw.accuracyRate === undefined || Number.isNaN(Number(raw.accuracyRate)) ? null : Number(raw.accuracyRate),
      solveSec,
      reviewSec,
      totalStudySec: solveSec + reviewSec,
      reviewCompleted: Boolean(raw.reviewCompleted),
      userAnswer: String(raw.userAnswer || ""),
      allFieldsFilled,
      adjustmentCount: evalRes.adjustmentCount,
      isValidAnswer: evalRes.isValid,
      validJournalEquiv: evalRes.validJournalEquiv,
      invalidReasons: evalRes.reasons,
    };
  },

  async importAndMergeSyncData(rawText) {
    let trimmed = String(rawText || "").trim();
    if (!trimmed) throw new Error("同期コードが空です。");

    // 同期用URL丸ごと貼り付けにも対応
    const hashIdx = trimmed.indexOf("#sync=");
    if (hashIdx !== -1) {
      const part = trimmed.slice(hashIdx + "#sync=".length).trim();
      try {
        trimmed = decodeURIComponent(part);
      } catch {
        trimmed = part;
      }
    }

    let payload;
    try {
      if (trimmed.startsWith("OZAWA_SYNC_V2Z:")) {
        if (typeof DecompressionStream === "undefined") {
          throw new Error("UNSUPPORTED_GZIP");
        }
        const b64u = trimmed.slice("OZAWA_SYNC_V2Z:".length);
        const jsonStr = await gunzipToString(base64UrlToBytes(b64u));
        payload = this._expandCompactSyncV2(JSON.parse(jsonStr));
      } else if (trimmed.startsWith("OZAWA_SYNC_V2:")) {
        const b64u = trimmed.slice("OZAWA_SYNC_V2:".length);
        payload = this._expandCompactSyncV2(JSON.parse(base64UrlToUtf8(b64u)));
      } else if (trimmed.startsWith("OZAWA_SYNC_V1:")) {
        const b64 = trimmed.slice("OZAWA_SYNC_V1:".length);
        payload = JSON.parse(base64ToUtf8(b64));
      } else if (trimmed.startsWith("{")) {
        const parsed = JSON.parse(trimmed);
        payload = parsed && parsed.v === 2 && Array.isArray(parsed.l) ? this._expandCompactSyncV2(parsed) : parsed;
      } else {
        throw new Error("INVALID_PREFIX");
      }
    } catch (err) {
      if (err && err.message === "UNSUPPORTED_GZIP") {
        throw new Error("お使いのブラウザは圧縮同期コードに未対応です。「JSONファイル保存」での連携をお試しください。");
      }
      if (err && err.message === "INVALID_PREFIX") {
        throw new Error("同期コードの形式が正しくありません（OZAWA_SYNC_... またはバックアップJSONを指定してください）。");
      }
      throw new Error("同期コードまたはファイルが破損しているか、途中で切れています。もう一度コピーしてお試しください。");
    }

    // 厳密スキーマ検証（無関係なJSONファイルの誤読込を確実に防止）
    const hasValidSchema =
      payload &&
      typeof payload === "object" &&
      typeof payload.v === "number" &&
      payload.v >= 1 &&
      (Array.isArray(payload.logs) || (payload.seisanhyo && typeof payload.seisanhyo === "object"));
    if (!hasValidSchema) {
      throw new Error("このファイル／コードは学習記録のバックアップデータではありません。");
    }

    const currentLogs = this.getStudyLogs();
    const logMap = new Map();
    currentLogs.forEach((l) => {
      if (l && l.logId) logMap.set(l.logId, l);
    });

    let addedLogs = 0;
    const incomingLogs = Array.isArray(payload.logs) ? payload.logs : [];
    incomingLogs.forEach((rawLog) => {
      const l = this._sanitizeIncomingLog(rawLog);
      if (!l) return;
      if (!logMap.has(l.logId)) {
        logMap.set(l.logId, l);
        addedLogs += 1;
      } else {
        const ex = logMap.get(l.logId);
        // 確定済み(reviewCompleted: true)を未確定より常に優先、同一ステータス間では大きい方を採用
        let chosenRev = Number(ex.reviewSec) || 0;
        let chosenDone = Boolean(ex.reviewCompleted);
        if (!ex.reviewCompleted && l.reviewCompleted) {
          chosenRev = Number(l.reviewSec) || 0;
          chosenDone = true;
        } else if (Boolean(ex.reviewCompleted) === Boolean(l.reviewCompleted)) {
          chosenRev = Math.max(Number(ex.reviewSec) || 0, Number(l.reviewSec) || 0);
        }
        logMap.set(l.logId, {
          ...ex,
          reviewSec: chosenRev,
          totalStudySec: (Number(ex.solveSec) || 0) + chosenRev,
          reviewCompleted: chosenDone,
        });
      }
    });

    const mergedLogs = Array.from(logMap.values()).sort(compareLogsChrono);

    const attemptCounter = new Map();
    mergedLogs.forEach((l) => {
      const k = `${l.subdomain}::${l.problemId}`;
      const n = (attemptCounter.get(k) || 0) + 1;
      attemptCounter.set(k, n);
      l.attemptNo = n;
    });

    if (!this._saveStudyLogs(mergedLogs)) {
      throw new Error("ブラウザの保存領域に書き込めませんでした。シークレットモードや空き容量を確認してください。");
    }

    // 精算表サマリーの再構築・マージ
    const curSeisan = this.getSeisanhyoProgress();
    const incSeisan = payload.seisanhyo && typeof payload.seisanhyo === "object" ? payload.seisanhyo : {};
    const mergedSeisan = { ...curSeisan };

    Object.entries(incSeisan).forEach(([pid, rec]) => {
      if (!rec || typeof rec !== "object") return;
      if (!mergedSeisan[pid]) {
        mergedSeisan[pid] = rec;
      } else {
        const a = mergedSeisan[pid];
        const aRatio = a.bestTotal > 0 ? a.bestScore / a.bestTotal : (Number(a.bestRate) || 0) / 100;
        const bRatio = rec.bestTotal > 0 ? rec.bestScore / rec.bestTotal : (Number(rec.bestRate) || 0) / 100;
        const EPS = 1e-9;
        const recBetter =
          bRatio > aRatio + EPS ||
          (Math.abs(bRatio - aRatio) <= EPS &&
            rec.bestTimeSec !== null &&
            rec.bestTimeSec !== undefined &&
            (a.bestTimeSec === null || a.bestTimeSec === undefined || rec.bestTimeSec < a.bestTimeSec));

        const bestScore = recBetter ? rec.bestScore : a.bestScore;
        const bestTotal = recBetter ? rec.bestTotal : a.bestTotal;
        const bestRate = bestTotal > 0 ? calcScoreRate(bestScore, bestTotal) : recBetter ? rec.bestRate : a.bestRate;
        const bestTimeSec = recBetter ? rec.bestTimeSec : a.bestTimeSec;

        mergedSeisan[pid] = {
          ...a,
          bestScore,
          bestTotal,
          bestRate,
          bestTimeSec,
          attempts: Math.max(Number(a.attempts) || 0, Number(rec.attempts) || 0),
          passed: bestTotal > 0 ? isPassScore(bestScore, bestTotal) : bestRate >= PASS_RATE,
          perfect: bestTotal > 0 ? bestScore === bestTotal : bestRate === 100,
        };
      }
    });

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
        const lRatio = l.maxScore > 0 ? l.score / l.maxScore : (Number(l.accuracyRate) || 0) / 100;
        const bRatio = best.maxScore > 0 ? best.score / best.maxScore : (Number(best.accuracyRate) || 0) / 100;
        const EPS = 1e-9;
        if (
          lRatio > bRatio + EPS ||
          (Math.abs(lRatio - bRatio) <= EPS && (Number(l.solveSec) || 0) < (Number(best.solveSec) || 0))
        ) {
          best = l;
        }
      });
      const last = list[list.length - 1];
      const bestRate = best.maxScore > 0 ? calcScoreRate(best.score, best.maxScore) : Number(best.accuracyRate) || 0;
      const lastRate = last.maxScore > 0 ? calcScoreRate(last.score, last.maxScore) : Number(last.accuracyRate) || 0;
      const prevLegacy = mergedSeisan[pid];
      mergedSeisan[pid] = {
        bestScore: best.score,
        bestTotal: best.maxScore,
        bestRate,
        bestTimeSec: best.solveSec,
        lastScore: last.score,
        lastTotal: last.maxScore,
        lastRate,
        lastTimeSec: last.solveSec,
        attempts: Math.max(list.length, prevLegacy ? Number(prevLegacy.attempts) || 0 : 0),
        passed: best.maxScore > 0 ? isPassScore(best.score, best.maxScore) : bestRate >= PASS_RATE,
        perfect: best.maxScore > 0 ? best.score === best.maxScore : bestRate === 100,
      };
    });
    if (!safeSetItem(SEISANHYO_PROGRESS_KEY, JSON.stringify(mergedSeisan))) {
      throw new Error("精算表データの保存に失敗しました。");
    }

    const curSh = this._getRawShiwakeStore();
    const incSh = payload.shiwake && typeof payload.shiwake === "object" ? payload.shiwake : null;
    const shLogs = mergedLogs.filter((l) => l.subdomain === "shiwake");
    if (shLogs.length > 0) {
      const rebuilt = {
        totalAttempts: shLogs.length,
        totalProblems: Math.max(curSh.totalProblems || DEFAULT_SHIWAKE_TOTAL, incSh ? Number(incSh.totalProblems) || 0 : 0),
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
      if (!this._saveRawShiwakeStore(rebuilt)) {
        throw new Error("仕訳データの保存に失敗しました。");
      }
    }

    return { addedLogs, totalLogs: mergedLogs.length };
  },

  /* =========================================================
     数値整形・カーソル維持・カンマ越え削除・IME保護・小澤先生メンター
     ========================================================= */
  isImeEnterEvent(e, lastCompEndAt = 0) {
    if (!e) return false;
    if (e.isComposing || e.keyCode === 229) return true;
    if (lastCompEndAt && Date.now() - lastCompEndAt < 60) return true;
    return false;
  },

  /**
   * 精算表金額入力欄での「カンマ直後 Backspace / カンマ直前 Delete」詰まりを解消
   * 処理した場合は true を返す
   */
  handleCurrencyCommaDeletion(e, inputEl) {
    if (!e || !inputEl || e.isComposing || e.keyCode === 229) return false;
    const start = inputEl.selectionStart;
    const end = inputEl.selectionEnd;
    if (start === null || end === null || start !== end) return false;
    const val = inputEl.value;

    if (e.key === "Backspace" && start >= 2 && val[start - 1] === ",") {
      e.preventDefault();
      // カンマの直前にある数字ごと1桁削除して再整形
      const nextRaw = val.slice(0, start - 2) + val.slice(start);
      inputEl.value = nextRaw;
      try {
        inputEl.setSelectionRange(start - 2, start - 2);
      } catch {}
      this.applyCurrencyFormatWithCaret(inputEl);
      return true;
    }

    if (e.key === "Delete" && start + 1 < val.length && val[start] === ",") {
      e.preventDefault();
      // カンマの直後にある数字ごと1桁削除して再整形
      const nextRaw = val.slice(0, start) + val.slice(start + 2);
      inputEl.value = nextRaw;
      try {
        inputEl.setSelectionRange(start, start);
      } catch {}
      this.applyCurrencyFormatWithCaret(inputEl);
      return true;
    }

    return false;
  },

  formatScoreLabel(score, total, rate) {
    return `${score}/${total}点(${formatRateText(rate)})`;
  },

  formatNumber(num) {
    if (num === null || num === undefined || num === "") return "";
    const n = Number(num);
    if (Number.isNaN(n)) return "";
    return n.toLocaleString("ja-JP", { maximumFractionDigits: 6 });
  },

  /**
   * 回答者入力の小数文字列を綺麗に整形（先頭ゼロ・末尾ドット除去＋3桁カンマ付与）
   * 例: "005" -> "5", "12." -> "12", "-00.50" -> "-0.50", "1081391" -> "1,081,391"
   */
  formatDecimalDisplay(raw) {
    const clean = this.formatDecimalInput(raw);
    if (!clean || clean === "-" || clean === "." || clean === "-.") return "";
    const isNeg = clean.startsWith("-");
    const unsigned = isNeg ? clean.slice(1) : clean;
    const parts = unsigned.split(".");
    let intPart = (parts[0] || "0").replace(/^0+(?=\d)/, "");
    if (!intPart) intPart = "0";
    const decPart = parts.length > 1 ? parts[1] : "";
    const intWithComma = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const isZeroVal = intPart === "0" && (!decPart || /^0+$/.test(decPart));
    const sign = isNeg && !isZeroVal ? "-" : "";
    return sign + intWithComma + (decPart ? `.${decPart}` : "");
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

  applyDecimalFormatWithCaret(inputEl) {
    const oldVal = inputEl.value;
    const selStart = inputEl.selectionStart ?? oldVal.length;
    const formatted = this.formatDecimalInput(oldVal);
    if (formatted === oldVal) return;
    const diff = oldVal.length - formatted.length;
    inputEl.value = formatted;
    const nextPos = Math.max(0, Math.min(formatted.length, selStart - diff));
    try {
      inputEl.setSelectionRange(nextPos, nextPos);
    } catch {}
  },

  toggleDecimalSign(inputEl) {
    const cur = this.formatDecimalInput(inputEl.value);
    if (cur.startsWith("-")) {
      inputEl.value = cur.slice(1);
    } else {
      inputEl.value = "-" + cur;
    }
    inputEl.focus();
  },

  updateInputFontScale(inputEl) {
    const len = inputEl.value.length;
    inputEl.classList.toggle("is-long", len >= 7 && len <= 9);
    inputEl.classList.toggle("is-xlong", len >= 10);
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

  getOzawaGradeFeedback(correctCount, totalCount) {
    const isPerfect = totalCount > 0 && correctCount === totalCount;
    const passed = isPassScore(correctCount, totalCount);
    if (isPerfect) {
      return {
        passed: true,
        judgeLabel: "満点合格！",
        mood: "laugh",
        text: "満点だ！素晴らしいね。仕訳から精算表への転記まで完璧に理解できているよ。事後テストもこの調子でいこう！",
      };
    }
    if (passed) {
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
