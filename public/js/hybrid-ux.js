// Hybrid UX layer for the dashboard: continue card, rank strip, quiz sheet, search, results next step, offline
// score queue, swipe, resume, progress rings, reading controls. It wraps existing functions; it owns no quiz logic.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plain = s => String(s || '').replace(/<[^>]*>/g, ' ').trim();
  const ready = () => typeof curUser !== 'undefined' && curUser && Object.keys(COURSES).length > 0;
  const calm = () => document.documentElement.hasAttribute('data-lowpower') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const onScreen = id => $(id) && $(id).classList.contains('on');
  const code = k => (COURSES[k] && COURSES[k].code) || String(k).toUpperCase();
  const wrap = (name, fn) => { const old = window[name]; if (typeof old === 'function') window[name] = function (...a) { return fn.call(this, old, ...a); }; };
  let rank = null;

  // ── offline score queue ──────────────────────────────────────
  const qKey = () => lk('outbox');
  const readQ = () => { try { return JSON.parse(localStorage.getItem(qKey())) || []; } catch (e) { return []; } };
  const writeQ = q => { try { localStorage.setItem(qKey(), JSON.stringify(q.slice(-30))); return true; } catch (e) { return false; } };
  let flushing = false;
  function paintNet() {
    let bar = $('hx-net');
    if (!bar) { bar = el('div'); bar.id = 'hx-net'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); }
    const n = ready() ? readQ().length : 0;
    bar.textContent = n ? `${n} result${n > 1 ? 's' : ''} saved on this phone, will sync` : (navigator.onLine ? '' : 'You are offline. Some screens may not load.');
    bar.hidden = !bar.textContent;
  }
  function queueScore(entry) {
    if (!ready() || readQ().some(x => x.clientId === entry.clientId)) return;
    if (writeQ([...readQ(), entry])) paintNet();
  }
  async function flush() {
    if (flushing || !ready() || !navigator.onLine) return;
    flushing = true;
    try {
      for (const entry of readQ()) {
        const r = await PhqAuth.authFetch(`/api/scores/${encodeURIComponent(curUser.matric)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }, 'student');
        if (!r.ok && (r.status >= 500 || r.status === 401 || r.status === 429)) break;   // try again later
        writeQ(readQ().filter(x => x.clientId !== entry.clientId));
      }
    } catch (e) { /* still offline */ }
    flushing = false; paintNet();
  }

  // ── progress rings (questions seen on this phone) ────────────
  const seen = () => load('seen', {});
  function markSeen() {
    const s = seen();
    quizQ.forEach((q, i) => { if (q.id && q.course && answers[i] !== null) { s[q.course] = s[q.course] || []; if (!s[q.course].includes(q.id)) s[q.course].push(q.id); } });
    Object.keys(s).forEach(k => { s[k] = s[k].slice(-1500); });
    save('seen', s);
  }
  function paintRings() {
    if (!ready()) return;
    const s = seen();
    Object.keys(COURSES).forEach(k => {
      const card = $('cc-' + k), total = COUNTS[k];
      if (!card || !total) return;
      const pct = Math.min(100, Math.round(((s[k] || []).length / total) * 100));
      let r = card.querySelector('.hx-ring');
      if (!r) { r = el('span', 'hx-ring'); card.appendChild(r); }
      r.style.setProperty('--p', pct);
      r.style.setProperty('--c', COURSES[k].color || 'var(--brand)');
      r.textContent = pct + '%';
      r.title = `${pct}% of ${code(k)} questions tried on this phone`;
    });
  }

  // ── continue card and rank strip ─────────────────────────────
  function savedAttempt() {
    try { return PhqAttemptRecovery.read(localStorage, 'quiz', currentStudentId(), Date.now(), validQuizRecovery); } catch (e) { return null; }
  }
  function nextAction() {
    const r = savedAttempt();
    if (r) {
      const done = r.type === 'voice' ? r.index : r.answers.filter(a => a !== null).length;
      return { title: `Resume ${r.title || 'your quiz'}`, sub: `${r.questions.length - done} questions left`, btn: 'Resume', run: () => restoreQuizAttempt(r) };
    }
    if (lastWrong.length) return { title: `Fix ${lastWrong.length} question${lastWrong.length > 1 ? 's' : ''}`, sub: 'You missed these in your last quiz', btn: 'Fix them', run: () => fixWrong() };
    const w = typeof weakTopics !== 'undefined' && weakTopics[0];
    if (w) return { title: `Practise ${w.tag || code(w.course)}`, sub: 'Your weakest topic', btn: 'Practise', run: () => startWeakTopicQuiz(w) };
    const p = load('lastpick', null);
    if (p && p.courses.some(c => COURSES[c])) return { title: `Practise ${p.courses.filter(c => COURSES[c]).map(code).join(', ')}`, sub: `${p.qty > 500 ? 'All' : p.qty} questions, ${p.mode} mode`, btn: 'Start', run: () => { apply(p); startQuiz(); } };
    return { first: true, title: 'Start your first quiz', sub: 'Pick a course and answer a few questions', btn: 'Choose', run: openPractise };
  }
  function paintHome() {
    const host = document.querySelector('#home .hv2');
    if (!host || !ready()) return;
    let strip = $('hx-rank'), card = $('hx-continue');
    if (!card) { card = el('div'); card.id = 'hx-continue'; host.prepend(card); }
    if (!strip) { strip = el('div'); strip.id = 'hx-rank'; host.prepend(strip); }
    const a = nextAction();
    card.className = a.first ? 'first' : '';
    card.innerHTML = `<div class="hx-c-t"><b>${esc(a.title)}</b><span>${esc(a.sub)}</span></div><button type="button">${esc(a.btn)}</button>`;
    card.querySelector('button').onclick = a.run;
    strip.hidden = !rank;
    if (rank) {
      const note = rank.status === 'risk' ? `Practise today or lose ${rank.cost} points` : rank.next ? `${rank.toNext} to ${rank.next}` : 'Top rank';
      strip.className = rank.status === 'risk' ? 'risk' : '';
      strip.innerHTML = `<b>${esc(rank.rank)}</b><span class="hx-track"><i style="width:${Math.max(0, Math.min(100, +rank.progress || 0))}%"></i></span><span>${esc(note)}</span>`;
    }
  }

  // ── bottom sheets ────────────────────────────────────────────
  function sheet(id, html) {
    let bg = $(id);
    if (!bg) {
      bg = el('div', 'sheet-bg'); bg.id = id;
      bg.addEventListener('click', e => { if (e.target === bg) bg.classList.remove('on'); });
      document.body.appendChild(bg);
    }
    bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-handle"></div>${html}</div>`;
    bg.classList.add('on');
    return bg;
  }
  const remember = () => save('lastpick', { courses: selCourses.slice(), mode: quizMode === 'wrong' ? 'practice' : quizMode, qty: selQtyVal });
  function apply(p) {
    const keys = p.courses.filter(c => COURSES[c]);
    if (keys.length) selCourses = keys;
    quizMode = p.mode; selQtyVal = p.qty;
    document.querySelectorAll('.cc[data-course]').forEach(c => c.classList.toggle('on', selCourses.includes(c.dataset.course)));
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('on', b.dataset.mode === quizMode));
    document.querySelectorAll('.qp').forEach(b => b.classList.toggle('on', (b.dataset.qty === 'all' ? 9999 : +b.dataset.qty) === selQtyVal));
    if ($('sel-badge')) $('sel-badge').textContent = selCourses.length + ' selected';
    syncHeroChip(); updateTimerLabel();
  }
  function openPractise() {
    if (!ready()) return;
    const last = load('lastpick', null) || { courses: selCourses, mode: quizMode, qty: selQtyVal };
    const pick = { courses: last.courses.filter(c => COURSES[c]), mode: last.mode === 'exam' ? 'exam' : 'practice', qty: last.qty };
    if (!pick.courses.length) pick.courses = selCourses.slice();
    const chip = (group, val, label, on) => `<button type="button" class="hx-chip${on ? ' on' : ''}" data-g="${group}" data-v="${esc(val)}" aria-pressed="${!!on}">${esc(label)}</button>`;
    const bg = sheet('hx-practise', `<div class="sheet-title">Practise</div>
      <div class="hx-label">Courses</div><div class="hx-chips">${Object.keys(COURSES).map(k => chip('c', k, code(k), pick.courses.includes(k))).join('')}</div>
      <div class="hx-label">Mode</div><div class="hx-chips">${chip('m', 'practice', 'Practice', pick.mode === 'practice')}${chip('m', 'exam', 'Exam', pick.mode === 'exam')}</div>
      <div class="hx-label">Questions</div><div class="hx-chips">${[10, 20, 40, 60].map(n => chip('q', n, n, pick.qty === n)).join('')}${chip('q', 9999, 'All', pick.qty === 9999)}</div>
      <button type="button" class="hx-go">Start quiz</button>`);
    bg.querySelector('.sheet').onclick = e => {
      const c = e.target.closest('.hx-chip');
      if (c) {
        const g = c.dataset.g, v = c.dataset.v;
        if (g === 'm' && v === 'exam' && !hasFeature('examMode')) return showPaywall(lockedMsg('Exam mode'));
        if (g === 'c') pick.courses = pick.courses.includes(v) ? pick.courses.filter(x => x !== v) : [...pick.courses, v];
        if (g === 'm') pick.mode = v;
        if (g === 'q') pick.qty = +v;
        bg.querySelectorAll(`.hx-chip[data-g="${g}"]`).forEach(b => {
          const on = g === 'c' ? pick.courses.includes(b.dataset.v) : String(pick[g === 'm' ? 'mode' : 'qty']) === b.dataset.v;
          b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
        });
        return;
      }
      if (e.target.closest('.hx-go')) {
        if (!pick.courses.length) return toast('Select at least one course');
        if (pick.mode !== 'exam' && !hasFeature('practiceQuestions')) return showPaywall(lockedMsg('Practice questions'));
        bg.classList.remove('on'); apply(pick); remember(); startQuiz();
      }
    };
  }
  function open(what) {
    if (what === 'practise') return openPractise();
    if (what === 'notes') return hasFeature('courseNotes') ? openCourseNotes(selCourses[0]) : showScr('notes-screen');
  }

  // ── search everything ────────────────────────────────────────
  let noteIndex = null;
  async function indexNotes() {
    if (noteIndex || !hasFeature('courseNotes')) return;
    noteIndex = [];
    await Promise.all(Object.keys(COURSES).slice(0, 12).map(async k => {
      try {
        const r = await PhqAuth.authFetch(`/api/course-notes/${encodeURIComponent(k)}`, {}, 'student');
        const d = r.ok ? await r.json() : {};
        (d.notes || []).forEach(n => noteIndex.push({ label: n.title, kind: `${code(k)} note`, run: () => openCourseNotes(k) }));
      } catch (e) {}
    }));
  }
  function searchItems() {
    const screens = [['Practise', openPractise], ['Flashcards', () => openFlashcards()], ['Study plan', () => openStudy()], ['Bookmarks', () => showScr('bookmarks')],
      ['My notes', () => showScr('notes-screen')], ['Quiz history', () => showScr('history')], ['Performance', () => showScr('performance')], ['Saved quizzes', () => showScr('saved-quizzes')],
      ['Achievements', () => openAchievements()], ['Settings', () => showScr('settings')], ['Contests', () => PhqShell.go('/contests')], ['Study rooms', () => PhqShell.go('/study-rooms')], ['Assistant', () => PhqShell.go('/chat')]]
      .map(([label, run]) => ({ label, kind: 'Tool', run }));
    const courses = Object.keys(COURSES).map(k => ({ label: `${code(k)} ${COURSES[k].name}`, kind: 'Course', run: () => { apply({ courses: [k], mode: 'practice', qty: selQtyVal }); remember(); openPractise(); } }));
    const topics = new Map();
    Object.keys(BANK).forEach(k => COURSES[k] && BANK[k].forEach(q => { if (q.tag && q.id) topics.set(`${k}|${q.tag}`, { label: q.tag, kind: `${code(k)} topic`, run: () => startWeakTopicQuiz({ course: k, tag: q.tag }) }); }));
    const mine = Object.entries(getNotes()).map(([id, n]) => ({ label: plain(n).slice(0, 70), kind: 'Your note', run: () => showScr('notes-screen') }));
    return [...courses, ...screens, ...topics.values(), ...mine, ...(noteIndex || [])];
  }
  function openSearch() {
    if (!ready()) return;
    const bg = sheet('hx-search', '<div class="sheet-title">Search</div><input type="search" id="hx-q" placeholder="Courses, notes, topics, tools" autocomplete="off" aria-label="Search everything"><div id="hx-hits"></div>');
    const input = $('hx-q'), hits = $('hx-hits');
    const draw = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      const found = searchItems().filter(i => words.every(w => `${i.label} ${i.kind}`.toLowerCase().includes(w))).slice(0, 30);
      hits.innerHTML = found.length ? found.map((i, n) => `<button type="button" data-n="${n}"><b>${esc(i.label)}</b><span>${esc(i.kind)}</span></button>`).join('') : '<p>Nothing found. Try a course code or a topic.</p>';
      hits.onclick = e => { const b = e.target.closest('[data-n]'); if (b) { bg.classList.remove('on'); showScr('home'); found[+b.dataset.n].run(); } };
    };
    input.oninput = draw; draw(); input.focus();
    indexNotes().then(() => { if (bg.classList.contains('on')) draw(); });
  }

  // ── quiz results ─────────────────────────────────────────────
  function fixWrong() {
    if (!lastWrong.length) return;
    quizMode = 'practice'; quizQ = lastWrong.map(q => ({ ...q }));
    answers = new Array(quizQ.length).fill(null); confirmed = new Array(quizQ.length).fill(false); timedOut = new Array(quizQ.length).fill(false); cur = 0;
    $('qt-title').textContent = 'Fix mistakes';
    showScr('quiz'); renderQ();
  }
  function paintNext() {
    let box = $('hx-next');
    if (!box) { box = el('div'); box.id = 'hx-next'; document.querySelector('#results .sbox-row').after(box); }
    const miss = {};
    quizQ.forEach((q, i) => { if (answers[i] !== q.ans || timedOut[i]) { const t = q.tag || code(q.course); miss[t] = (miss[t] || 0) + 1; } });
    const worst = Object.entries(miss).sort((a, b) => b[1] - a[1])[0];
    const n = lastWrong.length;
    box.innerHTML = `<div class="hx-c-t"><b>${worst ? 'Weakest: ' + esc(worst[0]) : 'Clean sheet'}</b><span>${worst ? `${worst[1]} missed in this quiz` : 'You got every question right'}</span></div><button type="button">${n ? `Fix ${n > 1 ? `these ${n} questions` : 'this question'}` : 'Practise more'}</button>`;
    box.querySelector('button').onclick = n ? fixWrong : openPractise;
  }
  function celebrate(msg) {
    toast(msg);
    if (calm()) return;
    const c = el('div', 'hx-burst', Array.from({ length: 18 }, (_, i) => `<i style="--a:${i * 20}deg;--d:${60 + (i % 3) * 30}px;--c:var(${['--brand', '--ok', '--warn'][i % 3]})"></i>`).join(''));
    document.body.appendChild(c); setTimeout(() => c.remove(), 900);
  }

  // ── reading controls for notes ───────────────────────────────
  const reading = () => load('reading', { size: 0, roomy: false, paper: false });
  function paintReader() {
    const box = $('cn-body'), note = box && box.querySelector('.np-note');
    if (!note) return;
    const r = reading(), card = note.closest('.np-card');
    note.style.fontSize = (16 + r.size * 2) + 'px';
    note.style.lineHeight = r.roomy ? '2' : '1.65';
    card.classList.toggle('hx-paper', r.paper);
    if (box.querySelector('.hx-read')) return;
    const bar = el('div', 'hx-read', '<button type="button" data-a="-">A−</button><button type="button" data-a="+">A+</button><button type="button" data-a="s">Spacing</button><button type="button" data-a="p">Paper</button>');
    bar.onclick = e => {
      const a = e.target.dataset.a; if (!a) return;
      const s = reading();
      if (a === '+') s.size = Math.min(3, s.size + 1);
      if (a === '-') s.size = Math.max(-1, s.size - 1);
      if (a === 's') s.roomy = !s.roomy;
      if (a === 'p') s.paper = !s.paper;
      save('reading', s); paintReader();
    };
    card.before(bar);
  }

  // ── useful empty screens ─────────────────────────────────────
  const EMPTY = { 'hist-body': 'Take a quiz', 'bmarks-body': 'Find questions to save', 'notes-body': 'Practise and add a note' };
  Object.entries(EMPTY).forEach(([id, label]) => {
    const box = $(id); if (!box) return;
    new MutationObserver(() => {
      const empty = box.querySelector('.hist-empty,.bmark-empty');
      if (!empty || empty.querySelector('.hx-go')) return;
      const b = el('button', 'hx-go', label); b.type = 'button'; b.onclick = openPractise; empty.appendChild(b);
    }).observe(box, { childList: true });
  });

  // ── swipe between questions ──────────────────────────────────
  let from = null;
  const body = $('quiz-body');
  body.addEventListener('touchstart', e => {
    // leave text boxes and wide tables or equations alone
    for (let n = e.target; n && n !== body; n = n.parentElement) if (n.tagName === 'TEXTAREA' || n.scrollWidth > n.clientWidth + 4) { from = null; return; }
    from = [e.touches[0].clientX, e.touches[0].clientY];
  }, { passive: true });
  body.addEventListener('touchend', e => {
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from[0], dy = e.changedTouches[0].clientY - from[1]; from = null;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    const to = cur + (dx < 0 ? 1 : -1);
    if (to >= 0 && to < quizQ.length) { clearAutoAdvance(); jumpTo(to); }
  }, { passive: true });

  // ── keep the attempt when the phone interrupts ───────────────
  const stash = () => { if (onScreen('quiz')) persistQuizRecovery(); };
  addEventListener('pagehide', stash);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stash(); else flush(); });

  // ── hooks into the existing app ──────────────────────────────
  addEventListener('phq:answer', e => { if (!calm() && navigator.vibrate) navigator.vibrate(e.detail.correct ? 20 : [30, 50, 30]); });
  addEventListener('phq:screen', e => {
    if (e.detail.id === 'home') setTimeout(() => { paintHome(); paintRings(); }, 0);
    const onNotes = /notes/.test(e.detail.id);
    document.querySelectorAll('#shared-glass-nav [data-tab^="#"]').forEach(a => a.classList.toggle('on', a.dataset.tab === '#notes' && onNotes));
    const homeTab = document.querySelector('#shared-glass-nav [data-tab="/dashboard"]');
    if (homeTab && (onNotes || e.detail.id === 'home')) homeTab.classList.toggle('on', !onNotes);
  });
  wrap('startQuiz', async function (old, ...a) { if (quizMode !== 'wrong') remember(); return old(...a); });
  wrap('showResults', function (old, ...a) {
    const fixing = $('qt-title').textContent === 'Fix mistakes' || missedRun;
    old(...a); markSeen(); paintNext();
    if (fixing && quizQ.length && !lastWrong.length) celebrate('Mistake list cleared');
  });
  wrap('buildCourseGrid', async function (old, ...a) { await old(...a); paintRings(); });
  wrap('openNoteReader', function (old, ...a) { old(...a); paintReader(); });
  wrap('loadWeakTopics', async function (old, ...a) { await old(...a); paintHome(); });
  if (window.PhqRank) {
    const show = PhqRank.show;
    PhqRank.show = (r, matric) => {
      let was = 0; try { was = +localStorage.getItem('wreddi-rank:' + matric) || 0; } catch (e) {}
      show(r, matric);
      if (r) { rank = r; paintHome(); if (was && r.level > was) celebrate(`Promoted to ${r.rank}!`); }
    };
  }
  // the course search in the top bar now searches everything
  const top = $('tb-search');
  if (top) { top.removeAttribute('oninput'); top.readOnly = true; top.placeholder = 'Search courses, notes, tools'; top.addEventListener('click', openSearch); top.addEventListener('keydown', e => { if (e.key === 'Enter') openSearch(); }); }
  const find = el('button', 'ib hx-find', '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>'); find.type = 'button'; find.setAttribute('aria-label', 'Search'); find.onclick = openSearch;
  document.querySelector('#home .tb-right')?.prepend(find);

  addEventListener('online', () => { paintNet(); flush(); });
  addEventListener('offline', paintNet);
  async function trialScore() {
    let t = null; try { t = JSON.parse(localStorage.getItem('phq_trial')); localStorage.removeItem('phq_trial'); } catch (e) {}
    if (!t || !t.total || !t.code || Date.now() - t.ts > 86400000) return;
    await pushScore({ correct: t.correct, total: t.total, pct: Math.round(t.correct / t.total * 100), wrong: t.total - t.correct, skip: 0, courses: t.code, mode: 'practice', perQuestion: t.perQuestion, clientId: 'trial-' + t.ts });
    showReadiness(t);
  }
  function showReadiness(t) {
    if (document.querySelector('.modal-bg.on')) return void setTimeout(() => showReadiness(t), 1000);   // let setup finish first
    const miss = {};
    (t.perQuestion || []).forEach(p => { if (!p.correct) miss[p.tag || 'General'] = (miss[p.tag || 'General'] || 0) + 1; });
    const weak = Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const mine = !!COURSES[t.course];
    const bg = sheet('hx-ready', `<div class="sheet-title">${esc(t.code)}: ${Math.round(t.correct / t.total * 100)}% ready</div>
      <p class="hx-note">From ${t.total} practice questions. This is not a predicted grade.</p>
      <div class="hx-label">${weak.length ? 'Work on these' : 'You got them all right'}</div>
      ${weak.map(([tag, n]) => `<div class="hx-weak"><span>${esc(tag)}</span><b>${n} missed</b></div>`).join('')}
      ${mine ? '' : `<p class="hx-note">Add ${esc(t.code)} to your courses in Profile to practise it.</p>`}
      <button type="button" class="hx-go">${mine ? 'Practise ' + esc(t.code) : 'Open Profile'}</button>`);
    bg.querySelector('.hx-go').onclick = () => {
      bg.classList.remove('on');
      if (!mine) return PhqShell.go('/profile');
      apply({ courses: [t.course], mode: 'practice', qty: 10 }); remember(); startQuiz();
    };
  }
  let tries = 0;
  const boot = setInterval(() => {
    if (!ready()) { if (++tries > 100) clearInterval(boot); return; }
    clearInterval(boot); paintHome(); paintRings(); paintNet(); flush(); trialScore();
  }, 200);

  window.PhqHybrid = { open, openSearch, queueScore, flush };
})();
