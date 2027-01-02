// Rank card for the dashboard and profile. Fills every [data-rank-card] and announces rank changes.
(function () {
  let last = null;
  const css = `.rk{margin:0 18px 12px;padding:20px;border-radius:var(--r16,16px);background:var(--surf);box-shadow:var(--sh)}
.rk-top{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.rk-name{font:800 22px/1.2 var(--ff-h,system-ui);color:var(--t1)}
.rk-pts{font-size:13px;color:var(--t3);white-space:nowrap}
.rk-ladder{display:flex;gap:4px;margin:16px 0 12px}
.rk-step{flex:1;height:8px;border-radius:4px;background:rgba(127,127,127,.18);overflow:hidden}
.rk-step i{display:block;height:100%;background:#3E5C8A}
.rk-note{font-size:12.5px;color:var(--t3);line-height:1.5}
.rk-note.risk{color:#c2410c;font-weight:600}
/* views reset padding on everything inside them, so the card has to out-rank that */
#view-profile .rk{margin:0 0 14px;padding:20px}
#view-leaderboard .rk{padding:20px}
#view-profile .rk-ladder,#view-leaderboard .rk-ladder{margin:16px 0 12px}`;

  function note(r) {
    if (r.status === 'risk') return `Practise today or lose ${r.cost} points.`;
    if (r.status === 'free') return 'You can skip today, but it uses your free day.';
    if (r.status === 'new') return 'Answer 20 questions to start climbing.';
    return r.next ? `${r.toNext} points to ${r.next}.` : 'You are at the top. Keep showing up to stay there.';
  }

  function paint() {
    if (!last) return;
    // one segment per rank: finished ones full, the current one filled to your progress
    const steps = [1, 2, 3, 4, 5, 6].map((n) => `<span class="rk-step"><i style="width:${n < last.level ? 100 : n === last.level ? last.progress : 0}%"></i></span>`).join('');
    const html = `<div class="rk"><div class="rk-top"><span class="rk-name">${last.rank}</span><span class="rk-pts">${last.points} points</span></div>
<div class="rk-ladder" aria-hidden="true">${steps}</div><div class="rk-note ${last.status === 'risk' ? 'risk' : ''}">${note(last)}</div></div>`;
    const pill = document.getElementById('tb-points');
    if (pill) pill.textContent = last.points;
    document.querySelectorAll('[data-rank-card]').forEach((el) => { el.innerHTML = html; });
  }

  function announce(r, matric) {
    try {
      const key = 'wreddi-rank:' + matric, was = Number(localStorage.getItem(key));
      localStorage.setItem(key, r.level);
      if (!was || was === r.level || !window.toast) return;
      setTimeout(() => window.toast(r.level > was ? `Promoted to ${r.rank}!` : `You dropped to ${r.rank}. Practise to climb back.`), 1500);
    } catch (e) { /* storage blocked: no alert */ }
  }

  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  window.PhqRank = { show(rank, matric) { if (!rank) return; last = rank; paint(); announce(rank, matric); } };
})();
