(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const screens = ['loading-screen', 'setup-screen', 'quiz-screen', 'result-screen'];
  const state = {
    bank: [],
    session: [],
    index: 0,
    results: [],
    submitted: false,
    skippedCurrent: false,
    phase: 'loading', // 'loading' | 'setup' | 'quiz' | 'result'
    solveTimer: null,
    reviewTimer: null,
    solveSec: 0,
    reviewSec: 0,
    currentLogId: null,
    bypassUnloadWarning: false,
  };
  const difficulties = ['基礎', '標準', '応用'];

  /* ---------- Active Timer Helpers (30s idle auto-pause, non-rollback) ---------- */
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
    $('shiwake-idle-banner').hidden = true;
    $('shiwake-timer-pill').classList.remove('is-paused', 'is-reviewing', 'is-skipped');
  }

  function renderTimerUI() {
    const pill = $('shiwake-timer-pill');
    const banner = $('shiwake-idle-banner');
    const isSolveRunning = state.phase === 'quiz' && !state.submitted && state.solveTimer && state.solveTimer.isRunning();
    const isReviewRunning = state.phase === 'quiz' && state.submitted && state.reviewTimer && state.reviewTimer.isRunning();
    const isPaused = (isSolveRunning && state.solveTimer.isPaused()) || (isReviewRunning && state.reviewTimer.isPaused());

    banner.hidden = !isPaused;
    pill.classList.toggle('is-paused', isPaused);

    if (isPaused) {
      pill.classList.remove('is-reviewing', 'is-skipped');
      if (state.submitted) {
        pill.textContent = `⏸ 停止中 解答${window.AppCommon.formatDuration(state.solveSec)}＋確認${window.AppCommon.formatDuration(state.reviewSec)}`;
      } else {
        pill.textContent = `⏸ 停止中 ${window.AppCommon.formatDuration(state.solveSec)}`;
      }
      return;
    }

    if (state.submitted && state.skippedCurrent) {
      pill.classList.remove('is-reviewing');
      pill.classList.add('is-skipped');
      pill.textContent = 'スキップ（記録対象外）';
      return;
    }

    pill.classList.remove('is-skipped');
    if (!state.submitted) {
      pill.classList.remove('is-reviewing');
      pill.textContent = `⏱ ${window.AppCommon.formatDuration(state.solveSec)}`;
    } else {
      pill.classList.add('is-reviewing');
      pill.textContent = `⏱ 解答 ${window.AppCommon.formatDuration(state.solveSec)} ＋ 確認中 ${window.AppCommon.formatDuration(state.reviewSec)}`;
    }
  }

  function startSolveTimer() {
    initTimers();
    stopAllTimers();
    state.solveSec = 0;
    state.reviewSec = 0;
    state.currentLogId = null;
    state.solveTimer.start(true);
    renderTimerUI();
  }

  function startReviewTimer() {
    initTimers();
    state.reviewSec = 0;
    state.reviewTimer.start(true);
    renderTimerUI();
  }

  function finalizeReviewIfPending() {
    if (state.submitted && state.currentLogId) {
      if (state.reviewTimer && state.reviewTimer.isRunning()) {
        state.reviewSec = state.reviewTimer.stop();
      }
      window.AppCommon.finishStudyReview(state.currentLogId, state.reviewSec);
      // 最後の結果エントリにも確定した復習時間を反映
      const lastRes = state.results[state.results.length - 1];
      if (lastRes && lastRes.logId === state.currentLogId) {
        lastRes.reviewSec = state.reviewSec;
      }
      state.currentLogId = null;
    }
  }

  /* ---------- Navigation Guard ---------- */
  function isSolvingNow() {
    return state.phase === 'quiz' && !state.submitted;
  }

  function confirmLeaveWhileSolving() {
    if (!isSolvingNow()) return true;
    if (state.solveTimer) state.solveTimer.suspendForDialog();
    const ok = confirm('解答中ですが、移動してもよろしいですか？\n（現在の問題の入力内容と経過時間は破棄されます）');
    if (!ok && state.solveTimer) {
      state.solveTimer.resumeFromDialog(true);
    }
    return ok;
  }

  function handleNavLinkClick(url, e) {
    if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0)) return;
    if (e) e.preventDefault();
    if (!confirmLeaveWhileSolving()) return;
    finalizeReviewIfPending();
    stopAllTimers();
    state.bypassUnloadWarning = true;
    window.location.href = url;
  }

  /* ---------- Screen Switching ---------- */
  function showScreen(id) {
    state.phase = id.replace('-screen', '');
    screens.forEach((screen) => { $(screen).hidden = screen !== id; });
    if (id !== 'quiz-screen') {
      stopAllTimers();
    }
    window.scrollTo(0, 0);
    if (id === 'quiz-screen') $('quiz-title').focus({ preventScroll: true });
    if (id === 'result-screen') $('result-title').focus({ preventScroll: true });
  }

  function chapterKey(problem) { return `${problem.chapter_no}|${problem.chapter_name}`; }

  function parseStrictPositiveInt(raw) {
    const s = String(raw || '').trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }

  function buildSettings() {
    const chapters = [...new Map(state.bank.map((problem) => [chapterKey(problem), problem])).values()]
      .sort((a, b) => a.chapter_no - b.chapter_no || a.chapter_name.localeCompare(b.chapter_name, 'ja'));
    const chapterContainer = $('chapter-options');
    chapterContainer.replaceChildren();
    chapters.forEach((chapter) => {
      const label = document.createElement('label');
      label.className = 'shiwake-option';
      const input = document.createElement('input');
      input.type = 'checkbox'; input.value = chapterKey(chapter); input.checked = true;
      input.addEventListener('change', updateAvailability);
      const text = document.createElement('span'); text.textContent = chapter.chapter_name;
      label.append(input, text); chapterContainer.append(label);
    });

    const difficultyContainer = $('difficulty-options');
    difficultyContainer.replaceChildren();
    difficulties.forEach((difficulty) => {
      const label = document.createElement('label'); label.className = 'shiwake-option';
      const input = document.createElement('input');
      input.type = 'checkbox'; input.value = difficulty; input.checked = true;
      input.addEventListener('change', updateAvailability);
      const text = document.createElement('span'); text.textContent = difficulty;
      label.append(input, text); difficultyContainer.append(label);
    });
    updateAvailability();
  }

  function checkedValues(containerId) {
    return new Set([...$(containerId).querySelectorAll('input:checked')].map((input) => input.value));
  }

  function matchingProblems() {
    const chapters = checkedValues('chapter-options');
    const levels = checkedValues('difficulty-options');
    return state.bank.filter((problem) => chapters.has(chapterKey(problem)) && levels.has(problem.difficulty));
  }

  function updateAvailability() {
    const count = matchingProblems().length;
    const requested = parseStrictPositiveInt($('question-count').value);
    const validAmount = requested !== null;
    $('matching-count').textContent = `該当問題数：${count}問`;
    const presets = document.querySelectorAll('[data-count]');
    presets.forEach((button) => button.classList.toggle('is-active', validAmount && Number(button.dataset.count) === requested));
    const selectedChapters = checkedValues('chapter-options').size;
    const selectedLevels = checkedValues('difficulty-options').size;
    const allChapters = $('chapter-options').querySelectorAll('input').length;
    $('toggle-chapters').textContent = selectedChapters === allChapters ? 'すべて解除' : 'すべて選択';
    $('start-button').disabled = count === 0 || !validAmount || requested > count;
    $('start-all').hidden = !(count > 0 && validAmount && requested > count);
    $('start-all').textContent = `該当する${count}問すべてで開始する`;

    let message = '';
    if (selectedChapters === 0 || selectedLevels === 0) message = '章と難易度をそれぞれ1つ以上選んでください。';
    else if (count === 0) message = 'この組み合わせに該当する問題はありません。章・難易度の選択を広げてください。';
    else if (!validAmount) message = '出題数には1以上の半角整数を入力してください。';
    else if (requested > count) message = `該当する問題が${count}問しかありません。出題数を${count}問以下に減らすか、章・難易度の選択を広げてください。`;
    $('setup-message').textContent = message;
  }

  function shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function startSession(problems) {
    finalizeReviewIfPending();
    state.session = problems;
    state.index = 0;
    state.results = [];
    showScreen('quiz-screen');
    renderQuestion();
  }

  function formatNonNegAmount(raw) {
    let digits = String(raw || '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, '');
    if (!digits) return '';
    if (digits.length > 12) digits = digits.slice(0, 12);
    digits = digits.replace(/^0+(?=\d)/, '');
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function applyShiwakeAmountCaret(input) {
    const oldVal = input.value;
    const selStart = input.selectionStart ?? oldVal.length;
    const rightPart = oldVal.slice(selStart);
    const digitsRight = (rightPart.replace(/[０-９]/g, '0').match(/[0-9]/g) || []).length;
    const formatted = formatNonNegAmount(oldVal);
    if (formatted !== oldVal) {
      input.value = formatted;
      if (document.activeElement === input) {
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
        try { input.setSelectionRange(newPos, newPos); } catch {}
      }
    }
  }

  function handleShiwakeCommaDeletion(e, input) {
    if (!e || e.isComposing || e.keyCode === 229) return false;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    if (start === null || end === null || start !== end) return false;
    const val = input.value;

    if (e.key === 'Backspace' && start >= 2 && val[start - 1] === ',') {
      e.preventDefault();
      input.value = val.slice(0, start - 2) + val.slice(start);
      try { input.setSelectionRange(start - 2, start - 2); } catch {}
      applyShiwakeAmountCaret(input);
      return true;
    }
    if (e.key === 'Delete' && start + 1 < val.length && val[start] === ',') {
      e.preventDefault();
      input.value = val.slice(0, start) + val.slice(start + 2);
      try { input.setSelectionRange(start, start); } catch {}
      applyShiwakeAmountCaret(input);
      return true;
    }
    return false;
  }

  function answerParts(problem) {
    return problem.parts || [{ label: '仕訳', debit: problem.debit, credit: problem.credit }];
  }

  function makeField(side, type, rowNumber, choices, partLabel, multiple) {
    const label = document.createElement('label'); label.className = 'shiwake-field';
    const name = `${side === 'debit' ? '借方' : '貸方'}${type === 'account' ? '科目' : '金額'}`;
    const span = document.createElement('span'); span.className = 'shiwake-field-label'; span.textContent = name;
    let control;
    if (type === 'account') {
      control = document.createElement('select');
      control.append(new Option('選択してください', ''));
      choices.forEach((choice) => control.append(new Option(choice, choice)));
    } else {
      control = document.createElement('input'); control.type = 'text';
      control.inputMode = 'numeric'; control.autocomplete = 'off'; control.placeholder = '0';
      control.maxLength = 16;
      control.addEventListener('input', (e) => {
        if (e.isComposing) return;
        applyShiwakeAmountCaret(control);
      });
      control.addEventListener('compositionend', () => applyShiwakeAmountCaret(control));
      control.addEventListener('keydown', (e) => handleShiwakeCommaDeletion(e, control));
    }
    control.dataset.side = side; control.dataset.kind = type;
    control.setAttribute('aria-label', `${multiple ? `${partLabel} ` : ''}${rowNumber}行目 ${name}`);
    label.append(span, control);
    return label;
  }

  function addRow(partElement, partLabel, multiple) {
    const container = partElement.querySelector('.shiwake-answer-rows');
    if (container.children.length >= 5) return;
    const rowNumber = container.children.length + 1;
    const row = document.createElement('div'); row.className = 'shiwake-entry-row';
    const choices = state.session[state.index].choices;
    row.append(
      makeField('debit', 'account', rowNumber, choices, partLabel, multiple),
      makeField('debit', 'amount', rowNumber, choices, partLabel, multiple),
      makeField('credit', 'account', rowNumber, choices, partLabel, multiple),
      makeField('credit', 'amount', rowNumber, choices, partLabel, multiple)
    );
    container.append(row);
    partElement.querySelector('.shiwake-add-row').hidden = container.children.length >= 5;
  }

  function renderAnswerParts(problem) {
    const container = $('answer-parts');
    container.replaceChildren();
    const parts = answerParts(problem);
    parts.forEach((part, index) => {
      const partElement = document.createElement('section');
      partElement.className = 'shiwake-answer-part';
      partElement.dataset.partIndex = String(index);
      if (parts.length > 1) {
        const heading = document.createElement('h3');
        heading.textContent = part.label || `仕訳${index + 1}`;
        partElement.append(heading);
      }
      const head = document.createElement('div');
      head.className = 'shiwake-entry-head';
      head.setAttribute('aria-hidden', 'true');
      ['借方科目', '借方金額', '貸方科目', '貸方金額'].forEach((name) => {
        const span = document.createElement('span'); span.textContent = name; head.append(span);
      });
      const rows = document.createElement('div'); rows.className = 'shiwake-answer-rows';
      const addButton = document.createElement('button');
      addButton.type = 'button'; addButton.className = 'shiwake-add-row';
      addButton.innerHTML = '＋ 行を追加 <span>最大5行</span>';
      addButton.addEventListener('click', () => addRow(partElement, part.label, parts.length > 1));
      partElement.append(head, rows, addButton);
      container.append(partElement);
      for (let i = 0; i < 3; i++) addRow(partElement, part.label, parts.length > 1);
    });
  }

  function renderQuestion() {
    const problem = state.session[state.index];
    state.submitted = false;
    state.skippedCurrent = false;
    state.currentLogId = null;
    $('quiz-position').textContent = `${state.index + 1} / ${state.session.length} 問目`;
    const percent = Math.round((state.index / state.session.length) * 100);
    $('quiz-progress').setAttribute('aria-valuenow', String(percent));
    $('quiz-progress-fill').style.width = `${percent}%`;
    $('question-chapter').textContent = problem.chapter_name;
    $('question-difficulty').textContent = problem.difficulty;
    $('question-text').textContent = problem.question;
    renderAnswerParts(problem);
    $('answer-error').hidden = true;
    $('feedback').hidden = true;
    $('next-button').disabled = false;
    $('answer-title').closest('.shiwake-answer-card').hidden = false;
    startSolveTimer();
  }

  function getSideEntries(partElement, side) {
    const entries = [];
    for (const row of partElement.querySelector('.shiwake-answer-rows').children) {
      const account = row.querySelector(`[data-side="${side}"][data-kind="account"]`).value;
      const amountEl = row.querySelector(`[data-side="${side}"][data-kind="amount"]`);
      const amountText = formatNonNegAmount(amountEl.value);
      amountEl.value = amountText;
      if (!account && !amountText) continue;
      const num = Number(amountText.replace(/,/g, ''));
      if (!account || !amountText || Number.isNaN(num) || num <= 0) return null;
      entries.push({ account, amount: num });
    }
    return entries;
  }

  function aggregate(entries) {
    const totals = new Map();
    entries.forEach(({ account, amount }) => totals.set(account, (totals.get(account) || 0) + amount));
    return totals;
  }

  function equalEntries(actual, expected) {
    const a = aggregate(actual), b = aggregate(expected);
    return a.size === b.size && [...b].every(([account, amount]) => a.get(account) === amount);
  }

  function renderCorrectEntries(problem) {
    const container = $('correct-entries'); container.replaceChildren();
    const parts = answerParts(problem);
    parts.forEach((part, index) => {
      const section = document.createElement('section');
      section.className = 'shiwake-correct-part';
      if (parts.length > 1) {
        const heading = document.createElement('h3');
        heading.textContent = part.label || `仕訳${index + 1}`;
        section.append(heading);
      }
      if (part.debit.length === 0 && part.credit.length === 0) {
        const note = document.createElement('p');
        note.textContent = '仕訳は不要です。';
        section.append(note);
      } else {
        const wrap = document.createElement('div'); wrap.className = 'shiwake-correct-table-wrap';
        const table = document.createElement('table'); table.className = 'shiwake-correct-table';
        const thead = document.createElement('thead');
        const headings = document.createElement('tr');
        ['借方科目', '金額', '貸方科目', '金額'].forEach((name) => {
          const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = name; headings.append(cell);
        });
        thead.append(headings);
        const body = document.createElement('tbody');
        const rowCount = Math.max(part.debit.length, part.credit.length);
        for (let i = 0; i < rowCount; i++) {
          const row = document.createElement('tr');
          const debit = part.debit[i], credit = part.credit[i];
          [debit?.account || '', debit ? formatNonNegAmount(debit.amount) : '', credit?.account || '', credit ? formatNonNegAmount(credit.amount) : '']
            .forEach((value) => { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); });
          body.append(row);
        }
        table.append(thead, body); wrap.append(table); section.append(wrap);
      }
      container.append(section);
    });
  }

  function renderUserEntries(problem, actualParts, skipped) {
    const container = $('user-entries');
    container.replaceChildren();
    if (skipped) {
      const note = document.createElement('p');
      note.className = 'shiwake-user-empty-note';
      note.textContent = '（スキップしたため未解答）';
      container.append(note);
      return;
    }
    const expectedParts = answerParts(problem);
    const list = Array.isArray(actualParts) ? actualParts : [];
    expectedParts.forEach((expPart, index) => {
      const act = list[index] || { debit: [], credit: [] };
      const section = document.createElement('section');
      section.className = 'shiwake-correct-part';
      if (expectedParts.length > 1) {
        const heading = document.createElement('h3');
        heading.textContent = expPart.label || `仕訳${index + 1}`;
        section.append(heading);
      }
      if (act.debit.length === 0 && act.credit.length === 0) {
        const note = document.createElement('p');
        note.className = 'shiwake-user-empty-note';
        note.textContent = '（空欄／仕訳なし）';
        section.append(note);
      } else {
        const wrap = document.createElement('div'); wrap.className = 'shiwake-correct-table-wrap';
        const table = document.createElement('table'); table.className = 'shiwake-correct-table';
        const thead = document.createElement('thead');
        const headings = document.createElement('tr');
        ['借方科目', '金額', '貸方科目', '金額'].forEach((name) => {
          const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = name; headings.append(cell);
        });
        thead.append(headings);
        const body = document.createElement('tbody');
        const rowCount = Math.max(act.debit.length, act.credit.length);
        for (let i = 0; i < rowCount; i++) {
          const row = document.createElement('tr');
          const debit = act.debit[i], credit = act.credit[i];
          [debit?.account || '', debit ? formatNonNegAmount(debit.amount) : '', credit?.account || '', credit ? formatNonNegAmount(credit.amount) : '']
            .forEach((value) => { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); });
          body.append(row);
        }
        table.append(thead, body); wrap.append(table); section.append(wrap);
      }
      container.append(section);
    });
  }

  function revealAnswer(correct, skipped, allFieldsFilled = true, actualParts = null) {
    if (state.submitted) return;
    state.submitted = true;
    state.skippedCurrent = Boolean(skipped);

    if (state.solveTimer) {
      state.solveSec = state.solveTimer.stop();
    }

    const problem = state.session[state.index];
    let logId = null;
    let savedLog = null;

    // 回答送信時のみ学習記録へ加算（スキップは記録・学習時間ともに除外）
    if (!skipped) {
      const res = window.AppCommon.recordShiwakeAnswer(
        problem.id,
        problem.chapter_no,
        problem.chapter_name,
        correct,
        state.solveSec,
        allFieldsFilled,
        `${problem.id}（${problem.difficulty}）`
      );
      logId = res.logId;
      savedLog = res.log;
      state.currentLogId = logId;
    }

    state.results.push({
      problem,
      correct,
      skipped: Boolean(skipped),
      logId,
      isValid: Boolean(logId && savedLog && savedLog.isValidAnswer),
      solveSec: skipped ? 0 : state.solveSec,
      reviewSec: 0,
    });

    $('answer-title').closest('.shiwake-answer-card').hidden = true;
    const feedback = $('feedback');
    feedback.classList.toggle('is-wrong', !correct);
    $('feedback-status').textContent = correct ? '✓ 正解です！' : skipped ? '↷ スキップしました' : '✕ 不正解です';

    const validPill = $('feedback-valid-pill');
    validPill.classList.remove('is-valid', 'is-invalid');
    if (skipped) {
      validPill.classList.add('is-invalid');
      validPill.textContent = '記録対象外（スキップ）';
    } else if (!logId) {
      validPill.classList.add('is-invalid');
      validPill.textContent = '保存失敗（学習記録に未反映）';
    } else if (savedLog && savedLog.isValidAnswer) {
      validPill.classList.add('is-valid');
      validPill.textContent = '有効解答（仕訳換算）+1';
    } else {
      validPill.classList.add('is-invalid');
      const reasons = (savedLog && savedLog.invalidReasons ? savedLog.invalidReasons : []).join('・');
      validPill.textContent = `有効解答対象外（${reasons || '条件未達'}）`;
    }

    const reviewNote = $('feedback-review-note');
    if (skipped) {
      reviewNote.classList.add('is-skipped');
      reviewNote.textContent = '※スキップした問題は学習記録・累積時間にはカウントされません。確認が終わったら下のボタンを押してください。';
    } else {
      reviewNote.classList.remove('is-skipped');
      reviewNote.textContent = '※解説の確認時間も累積学習時間として計測しています（30秒以上無操作で一時停止）。確認が終わったら下のボタンを押してください。';
    }

    renderUserEntries(problem, actualParts, skipped);
    renderCorrectEntries(problem);
    $('question-intent').textContent = problem.intent;
    $('question-explanation').textContent = problem.explanation;
    const isLast = state.index === state.session.length - 1;
    $('next-button').disabled = false;
    $('next-button').textContent = isLast ? '✅ 解説を確認して結果を見る' : '✅ 解説を確認して次の問題へ';
    feedback.hidden = false;

    const percent = Math.round(((state.index + 1) / state.session.length) * 100);
    $('quiz-progress').setAttribute('aria-valuenow', String(percent));
    $('quiz-progress-fill').style.width = `${percent}%`;

    if (!skipped && logId) {
      startReviewTimer();
    } else {
      renderTimerUI();
    }
    feedback.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function submitAnswer() {
    if (state.submitted) return;
    const problem = state.session[state.index];
    const expected = answerParts(problem);
    const actual = [...$('answer-parts').children].map((partElement) => ({
      debit: getSideEntries(partElement, 'debit'),
      credit: getSideEntries(partElement, 'credit'),
    }));
    if (actual.some((part) => part.debit === null || part.credit === null)) {
      $('answer-error').textContent = '入力した科目と金額をセットで入力し、金額は1以上にしてください。';
      $('answer-error').hidden = false;
      return;
    }
    $('answer-error').hidden = true;

    // 空欄・片側のみのパートがある場合は誤送信防止の確認を出す（仕訳不要問題のネタバレにならない中立文言）
    const hasEmptyOrOneSidedPart = actual.some((part) => part.debit.length === 0 || part.credit.length === 0);
    if (hasEmptyOrOneSidedPart) {
      if (state.solveTimer) state.solveTimer.suspendForDialog();
      const ok = confirm('借方・貸方のいずれかが空欄の解答欄があります。このまま解答しますか？\n（※仕訳不要の問題であればそのまま解答してください。それ以外の問題では不正解・有効解答対象外になります）');
      if (!ok) {
        if (state.solveTimer) state.solveTimer.resumeFromDialog(true);
        return;
      }
    }

    // 必要な解答欄の入力完了判定（仕訳不要問題＝期待仕訳が空のパートは空欄送信で入力完了扱い）
    const allFieldsFilled = expected.every((expPart, idx) => {
      const actPart = actual[idx];
      if (!actPart) return false;
      const expectsNoEntry = expPart.debit.length === 0 && expPart.credit.length === 0;
      if (expectsNoEntry) {
        return true;
      }
      return actPart.debit.length > 0 && actPart.credit.length > 0;
    });

    const variants = [expected, ...(problem.alternatives || []).map((variant) => variant.parts || [variant])];
    const correct = variants.some((parts) => parts.length === actual.length && parts.every((part, index) =>
      equalEntries(actual[index].debit, part.debit) && equalEntries(actual[index].credit, part.credit)));
    revealAnswer(correct, false, allFieldsFilled, actual);
  }

  function renderResults() {
    finalizeReviewIfPending();
    stopAllTimers();
    const correct = state.results.filter((result) => result.correct).length;
    const total = state.results.length;
    const validCount = state.results.filter((r) => r.isValid).length;
    const totalSolve = state.results.reduce((a, r) => a + (r.solveSec || 0), 0);
    const totalReview = state.results.reduce((a, r) => a + (r.reviewSec || 0), 0);

    $('result-score').textContent = `${correct} / ${total} 問正解`;
    $('result-rate').textContent = `正答率 ${window.AppCommon.formatRateText(window.AppCommon.calcPureRate1(correct, total))}`;
    $('result-meta').textContent = `有効解答（仕訳換算）：+${validCount} ／ 今回学習時間：${window.AppCommon.formatDuration(totalSolve + totalReview)}（解答 ${window.AppCommon.formatDuration(totalSolve)} ＋ 確認 ${window.AppCommon.formatDuration(totalReview)}）`;
    $('result-message').textContent = correct === total ? '全問正解です。よくできました！' : '間違えた問題は、復習でもう一度挑戦できます。';

    const list = $('result-items'); list.replaceChildren();
    state.results.forEach(({ problem, correct: isCorrect, skipped }, index) => {
      const item = document.createElement('li');
      const icon = document.createElement('span');
      icon.className = `shiwake-result-icon ${isCorrect ? 'is-correct' : 'is-wrong'}`;
      icon.textContent = isCorrect ? '✓' : '✕';
      icon.setAttribute('aria-label', isCorrect ? '正解' : skipped ? 'スキップ' : '不正解');
      const snippet = document.createElement('span'); snippet.className = 'shiwake-result-snippet';
      snippet.textContent = `${index + 1}. ${problem.question}`;
      item.append(icon, snippet); list.append(item);
    });
    $('review-button').hidden = correct === total;
    showScreen('result-screen');
  }

  function wireEvents() {
    $('nav-boki3').addEventListener('click', (e) => handleNavLinkClick('boki3.html', e));
    $('nav-home').addEventListener('click', (e) => handleNavLinkClick('index.html', e));
    $('nav-analytics').addEventListener('click', (e) => handleNavLinkClick('analytics.html', e));

    $('shiwake-resume-btn').addEventListener('click', () => {
      if (state.solveTimer && state.solveTimer.isRunning()) state.solveTimer.resume();
      if (state.reviewTimer && state.reviewTimer.isRunning()) state.reviewTimer.resume();
    });

    $('toggle-chapters').addEventListener('click', () => {
      const inputs = [...$('chapter-options').querySelectorAll('input')];
      const shouldCheck = inputs.some((input) => !input.checked);
      inputs.forEach((input) => { input.checked = shouldCheck; });
      updateAvailability();
    });
    $('question-count').addEventListener('input', updateAvailability);
    document.querySelectorAll('[data-count]').forEach((button) => button.addEventListener('click', () => {
      $('question-count').value = button.dataset.count; updateAvailability();
    }));
    $('start-button').addEventListener('click', () => {
      updateAvailability();
      if ($('start-button').disabled) return;
      const req = parseStrictPositiveInt($('question-count').value);
      if (!req) return;
      startSession(shuffle(matchingProblems()).slice(0, req));
    });
    $('start-all').addEventListener('click', () => {
      const matches = matchingProblems();
      if (matches.length) startSession(shuffle(matches));
    });
    $('submit-button').addEventListener('click', submitAnswer);
    $('skip-button').addEventListener('click', () => {
      if (state.submitted) return;
      if (state.solveTimer) state.solveTimer.suspendForDialog();
      const ok = confirm('この問題をスキップして答えを見ますか？\n（※入力内容は破棄され、学習記録・回答数にはカウントされません）');
      if (!ok) {
        if (state.solveTimer) state.solveTimer.resumeFromDialog(true);
        return;
      }
      revealAnswer(false, true, false, null);
    });
    $('next-button').addEventListener('click', () => {
      if ($('next-button').disabled) return;
      $('next-button').disabled = true;
      finalizeReviewIfPending();
      if (state.index === state.session.length - 1) {
        renderResults();
      } else {
        state.index++;
        renderQuestion();
        window.scrollTo(0, 0);
        $('quiz-title').focus({ preventScroll: true });
      }
    });
    $('review-button').addEventListener('click', () => {
      const wrongProblems = state.results.filter((result) => !result.correct).map((result) => result.problem);
      if (wrongProblems.length) startSession(wrongProblems);
    });
    $('back-to-setup').addEventListener('click', () => {
      updateAvailability();
      showScreen('setup-screen');
    });

    window.addEventListener('pagehide', () => {
      if (state.submitted && state.currentLogId && state.reviewTimer) {
        window.AppCommon.updateStudyReviewSec(state.currentLogId, state.reviewTimer.getEffectiveSeconds());
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.submitted && state.currentLogId && state.reviewTimer) {
        window.AppCommon.updateStudyReviewSec(state.currentLogId, state.reviewTimer.getEffectiveSeconds());
      }
      if (isSolvingNow() && !state.bypassUnloadWarning) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function init() {
    wireEvents();
    try {
      const response = await fetch('./data/shiwake_data.json');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data) || data.length === 0) throw new Error('問題データが空です');
      state.bank = data;
      window.AppCommon.setShiwakeTotalCount(data.length);
      buildSettings();
      showScreen('setup-screen');
    } catch (error) {
      $('loading-screen').textContent = '問題を読み込めませんでした。HTTPサーバーで開いてから、ページを再読み込みしてください。';
      console.error('仕訳問題の読み込みに失敗しました:', error);
    }
  }

  init();
})();
