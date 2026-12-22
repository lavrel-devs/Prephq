// On page load, sends a student without a verified email to /add-email.html. It never runs again mid-session, and it
// stays out of the way while an unfinished quiz or written exam is saved on this device.
(async function () {
  if (!window.PhqAuth || !PhqAuth.getSession()) return;
  try {
    const res = await PhqAuth.authFetch('/api/email-gate');
    if (!res.ok) return;
    const d = await res.json();
    if (!d.needsEmail) return;
    const R = window.PhqAttemptRecovery;
    if (R && ['quiz', 'written'].some(k => R.read(localStorage, k, d.matric))) return;
    if (!d.required) {
      if (localStorage.getItem('phq_email_skip') === d.matric) return;
      if (/^\/[qc]\//.test(location.pathname)) return; // a shared quiz is about to open
    }
    PhqAuth.stashShareLink();
    location.replace('/add-email.html');
  } catch (e) { /* offline: try again on the next load */ }
})();
