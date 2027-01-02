'use strict';
// Public, crawlable marketing pages: /jamb, /waec, /neco, /pricing, /faq.
// The app itself is a login-gated shell, so without these a search engine only ever sees the home page. Each page is
// real server-rendered HTML with its own <title>, meta description and canonical (from seo.service PUBLIC_PAGES), real
// <a href> links to the other public pages, and no JavaScript needed to read the content.
// Styling reuses /css/legal.css (the same document layout the policy pages use), so there is no new CSS.
// Numbers (questions, minutes, grade bands, subject combinations) come from utils/secondary.js so the pages can't drift
// from what the app really does.

const S = require('./seo.service');
const SEC = require('../utils/secondary');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const NAV = [['/jamb', 'JAMB'], ['/waec', 'WAEC'], ['/neco', 'NECO'], ['/pricing', 'Pricing'], ['/faq', 'FAQ']];

function headTags(pagePath) {
  const m = S.metaFor(pagePath);
  const og = S.openGraphTags(pagePath);
  const tw = S.twitterTags(pagePath);
  const breadcrumbs = breadcrumbFor(pagePath);
  return `
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="author" content="Wreddi">
<meta name="language" content="en-NG">
<title>${esc(m.title)}</title>
<meta name="description" content="${esc(m.desc)}">
<link rel="canonical" href="${esc(S.canonicalFor(pagePath))}">
<link rel="alternate" type="text/markdown" href="${esc(S.canonicalFor(pagePath))}" title="${esc(m.title)}">
${og}
${tw}
<script type="application/ld+json">${S.jsonLdOrganization()}</script>
<script type="application/ld+json">${S.jsonLdWebSite()}</script>
<script type="application/ld+json">${S.jsonLdWebPage(pagePath)}</script>
${breadcrumbs ? `<script type="application/ld+json">${breadcrumbs}</script>` : ''}
<link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png?v=2">
<link rel="icon" type="image/png" sizes="48x48" href="/icons/favicon-48.png?v=2">
<link rel="shortcut icon" href="/icons/favicon.ico?v=2">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=2">
<link rel="manifest" href="/manifest.json">
<link rel="stylesheet" href="/vendor/fonts.css">
<link rel="stylesheet" href="/css/glass.css">
<link rel="stylesheet" href="/css/tokens.css">
<link rel="stylesheet" href="/css/legal.css">
<link rel="stylesheet" href="/css/hybrid.css">`;
}

function breadcrumbFor(pagePath) {
  if (pagePath === '/') return null;
  const labels = { jamb: 'JAMB', waec: 'WAEC', neco: 'NECO', pricing: 'Pricing', faq: 'FAQ' };
  const key = pagePath.replace(/^\//, '');
  return S.jsonLdBreadcrumbList(pagePath, [labels[key] || key]);
}

function layout(pagePath, body, script) {
  const m = S.metaFor(pagePath);
  const nav = NAV.map(([href, label]) => `<a href="${href}"${href === pagePath ? ' class="on"' : ''}>${label}</a>`).join('');
  const foot = [['/', 'Home'], ...NAV, ['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/login', 'Log in'], ['/register', 'Sign up free']]
    .map(([href, label]) => `<a href="${href}">${label}</a>`).join('');
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<script src="/js/theme.js"></script>
${headTags(pagePath)}
</head>
<body>
<header class="lg-top"><a class="lg-brand" href="/"><img src="/icons/logo-mark.png?v=2" alt="" width="28" height="28" style="vertical-align:middle;margin-right:8px">Wreddi</a><nav class="lg-nav" aria-label="Main">${nav}</nav></header>
<main class="lg-wrap">
${body}
</main>
<footer class="lg-foot"><div>${foot}</div><div>&copy; Wreddi · Made in Nigeria</div></footer>${script ? `\n<script>${script}</script>` : ''}
</body>
</html>
`;
}

const cta = (lead) => `<div class="lg-box"><b>${esc(lead)}</b> No card needed. <a href="/register">Create a free account</a> or <a href="/login">log in</a>.</div>`;

const otherLinks = (current) => {
  const exams = [['/jamb', 'JAMB'], ['/waec', 'WAEC'], ['/neco', 'NECO']].filter(([h]) => h !== '/' + current);
  return `<h2>Keep exploring</h2><p>${exams.map(([h, l]) => `<a href="${h}">${l} practice</a>`).join(' · ')} · <a href="/pricing">Pricing</a> · <a href="/faq">FAQ</a> · <a href="/">Wreddi home</a></p>`;
};

// Only what the app itself enforces (validateSubjects): English for JAMB; English and Mathematics for WAEC / NECO.
const compulsoryFor = key => (key === 'jamb' ? [SEC.KEY_ENG] : [SEC.KEY_ENG, SEC.KEY_MTH]);
function subjectList(subjects, key) {
  if (!subjects || !subjects.length) return '';
  const must = compulsoryFor(key);
  return `<ul>${subjects.map(s => `<li>${esc(s.title)}${must.includes(SEC.subjectKey(s.code || '')) ? ' (compulsory)' : ''}</li>`).join('')}</ul>`;
}

// Paper sizes. The admin can tune these at runtime (services/platformConfig.service paperShape), so the route passes the live
// numbers in; this is the built-in default used when none are given.
//   jamb -> { full: { minutes, first, other }, mini: { ... } }   waec / neco -> { full: { minutes, questions }, mini: { ... } }
function defaultShape(key) {
  const p = SEC.PAPERS[key];
  return key === 'jamb'
    ? { full: { minutes: p.minutes, first: p.firstSubjectQs, other: p.otherSubjectQs }, mini: { minutes: p.mini.minutes, first: p.mini.first, other: p.mini.other } }
    : { full: { minutes: p.minutes, questions: p.questions }, mini: { minutes: p.mini.minutes, questions: p.mini.questions } };
}

const titleByCode = code => { const s = SEC.SUBJECTS.find(x => x.code === code); return s ? s.title : code; };

// ── Exam pages ────────────────────────────────────────────────
function jambBody(subjects, shape) {
  const n = SEC.PAPERS.jamb.subjectCount, f = shape.full, m = shape.mini;
  const fullTotal = f.first + f.other * (n - 1), miniTotal = m.first + m.other * (n - 1);
  const hours = f.minutes / 60;
  return `<h1>JAMB UTME CBT practice</h1>
<p class="lg-meta">${esc(SEC.EXAMS.jamb.label)} · free to start</p>
<p>Wreddi lets you practise for the JAMB UTME on your phone. Answer questions subject by subject, then sit a timed mock and see your score straight away.</p>
${cta('Practise JAMB free.')}
<h2>How the JAMB mock works</h2>
<ul>
<li>Four subjects: English Language plus three others.</li>
<li>${f.first} questions in English Language and ${f.other} in each of the other subjects, so ${fullTotal} questions in all.</li>
<li>${f.minutes} minutes${Number.isInteger(hours) && hours > 1 ? ` (${hours} hours)` : ''}, on the clock.</li>
<li>Each subject is marked out of 100, so your total is out of 400.</li>
<li>Short on time? A mini mock has ${miniTotal} questions in ${m.minutes} minutes.</li>
</ul>
<h2>Subjects you can practise</h2>
${subjectList(subjects, 'jamb')}
<h2>Typical JAMB subject combinations</h2>
<p>A guide only. Universities set their own requirements, so always confirm with the school you are applying to.</p>
<div class="lg-tablewrap"><table><thead><tr><th>Course of study</th><th>Subjects</th></tr></thead><tbody>
${SEC.JAMB_COMBOS.map(c => `<tr><td>${esc(c.course)}</td><td>${c.subjects.map(code => esc(titleByCode(code))).join(', ')}</td></tr>`).join('\n')}
</tbody></table></div>
${otherLinks('jamb')}`;
}

function gradeTable() {
  return `<div class="lg-tablewrap"><table><thead><tr><th>Grade</th><th>Score from</th><th>Meaning</th></tr></thead><tbody>
${SEC.GRADE_BANDS.map(b => `<tr><td>${b.grade}</td><td>${b.min}%</td><td>${esc(b.label)}</td></tr>`).join('\n')}
</tbody></table></div>`;
}

function waecNecoBody(key, subjects, shape) {
  const ex = SEC.EXAMS[key], f = shape.full, m = shape.mini;
  const name = key === 'waec' ? 'WAEC WASSCE (West African Senior School Certificate Examination)' : 'NECO SSCE (Senior School Certificate Examination)';
  const body = key === 'waec' ? 'the West African Examinations Council' : 'the National Examinations Council';
  return `<h1>${esc(ex.short)} past questions and practice</h1>
<p class="lg-meta">${esc(ex.label)} · free to start</p>
<p>Practise for the ${esc(name)}, set by ${body}. Work through objective questions one subject at a time, take a timed paper and see your grade straight away.</p>
${cta(`Practise ${ex.short} free.`)}
<h2>How ${esc(ex.short)} practice works on Wreddi</h2>
<ul>
<li>One subject at a time, so you can focus on the paper you find hardest.</li>
<li>${f.questions} objective questions in ${f.minutes} minutes. These are Wreddi's practice settings, not the official paper length.</li>
<li>A quick version has ${m.questions} questions in ${m.minutes} minutes.</li>
<li>Your score is turned into a ${esc(ex.short)}-style grade from A1 to F9.</li>
<li>You can choose up to nine subjects. English Language and Mathematics are compulsory.</li>
</ul>
<h2>${esc(ex.short)} grades</h2>
<p>WAEC and NECO use the same A1 to F9 scale. A1 to C6 counts as a credit, D7 and E8 are passes, and F9 is a fail.</p>
${gradeTable()}
<p>A common benchmark is five credits including English Language and Mathematics. Wreddi checks your best grades against it, but your school or university may set its own requirement.</p>
<h2>Subjects you can practise</h2>
${subjectList(subjects, key)}
${otherLinks(key)}`;
}

// ── FAQ ───────────────────────────────────────────────────────
// Same questions and answers as the FAQ on the home page. Static, authored here, never user input.
const FAQ = [
  ['How do I log in?', 'Tap <b>Log in</b> at the top of the page. Choose whether you are signing in as a university student, secondary-school/JAMB student or platform admin, then enter your ID and password. If you haven\'t signed up yet, tap <b>Sign up free</b> first.'],
  ['What do I need to sign up?', 'Your name, school or university details, a student ID or exam number, a phone number and a password. You do not need a card to create an account.'],
  ['What is Wreddi?', 'Wreddi is one study app for Nigerian students preparing for JAMB, WAEC, NECO, school exams and university courses. Practise questions, take tests and see what to work on next.'],
  ['Do I need a code or an invitation?', 'No. Sign-up is free and open to everyone. Create an account and start practising straight away.'],
  ['Can I practise theory questions, not just multiple choice?', 'Yes. In <b>Written Exam</b> you type your answers against the clock, and the AI marks them against a marking scheme, shows the points you missed and gives a model answer.'],
  ['Can I revise without reading the screen?', 'Yes. <b>Voice quiz</b> reads each question aloud and listens for your answer. It needs microphone permission, and how well it listens depends on your phone and browser.'],
  ['Is it really free?', 'Yes. The free plan gives you a daily allowance of questions, AI quizzes and AI chat messages. Upgrade only if you want more.'],
  ['How do I upgrade?', 'Choose a plan from your profile and message us on WhatsApp. We activate your plan from our side, so there\'s no card or online payment step.'],
  ['I forgot my password. What now?', 'On the Log in page, tap “Forgot password”. Your request goes to an admin on WhatsApp, who helps you get back in.'],
  ['Do I need to download anything?', 'No. Wreddi works in your phone\'s browser, the same way you open any website. You can also add it to your home screen if you like.'],
];

function faqBody() {
  return `<h1>Frequently asked questions</h1>
<p>Everything you'd want to know before you start practising for JAMB, WAEC, NECO or your university courses on Wreddi.</p>
${FAQ.map(([q, a]) => `<h2>${esc(q)}</h2>\n<p>${a}</p>`).join('\n')}
${cta('Ready to start?')}
<h2>Keep exploring</h2><p><a href="/jamb">JAMB practice</a> · <a href="/waec">WAEC practice</a> · <a href="/neco">NECO practice</a> · <a href="/pricing">Pricing</a> · <a href="/">Wreddi home</a></p>`;
}

// ── Pricing ───────────────────────────────────────────────────
// The plan prices are set by the admin and served at /api/plans, so they are filled in by a few lines of script instead
// of being hardcoded here. The text around them is real HTML, so the page reads fine without JavaScript.
function pricingBody() {
  return `<h1>Wreddi pricing</h1>
<p>Start free. Upgrade when you are ready. There are no hidden fees and no online card payments: upgrading is a quick message to us on WhatsApp.</p>
<h2>Free plan</h2>
<p>₦0, no card needed. You get a daily allowance of practice questions, AI quizzes and AI chat messages, plus progress and weak-topic tracking.</p>
<p><a href="/register">Create a free account</a></p>
<h2>Premium plan</h2>
<p>More practice, more AI quizzes and more AI chat messages, with full access to every feature. Prices are in naira:</p>
<ul id="live-prices"><li>Premium prices are shown here when the page loads. Message us on WhatsApp from your profile to ask for the current price.</li></ul>
<h2>How to upgrade</h2>
<ol class="lg-ol"><li>Create a free account and log in.</li><li>Choose a plan from your profile.</li><li>Message us on WhatsApp. We activate your plan from our side.</li></ol>
<h2>Keep exploring</h2><p><a href="/faq">Read the FAQ</a> · <a href="/jamb">JAMB practice</a> · <a href="/waec">WAEC practice</a> · <a href="/neco">NECO practice</a> · <a href="/">Wreddi home</a></p>`;
}

const PRICING_SCRIPT = `(function(){var el=document.getElementById('live-prices');if(!el||!window.fetch)return;
var label={daily:'per day',weekly:'per week',monthly:'per month',yearly:'per year',lifetime:'one-off'};
fetch('/api/plans').then(function(r){return r.ok?r.json():Promise.reject();}).then(function(p){
var rows=(p.periods||[]).filter(function(x){return x.price!=null;});if(!rows.length)return;el.textContent='';
rows.forEach(function(x){var li=document.createElement('li');li.textContent='\\u20A6'+Number(x.price).toLocaleString('en-NG')+' '+(label[x.key]||x.key);el.appendChild(li);});
}).catch(function(){});})();`;

// ── Public API ────────────────────────────────────────────────
// `subjects`: [{ code, title }] for the exam being shown and `shape`: its live paper sizes (see defaultShape). The route supplies
// both, from the database / admin settings, falling back to the built-in lists and defaults.
const renderExamPage = (key, subjects, shape) => { const sh = shape || defaultShape(key); return layout('/' + key, key === 'jamb' ? jambBody(subjects, sh) : waecNecoBody(key, subjects, sh)); };
const renderPricingPage = () => layout('/pricing', pricingBody(), PRICING_SCRIPT);
const renderFaqPage = () => {
  const faqJson = S.jsonLdFAQPage('/faq', FAQ);
  return layout('/faq', faqBody(), null);
};

// Built-in subject list for an exam (used when the database is unavailable or has none yet).
const fallbackSubjects = key => SEC.SUBJECTS.filter(s => s.exams.includes(key)).map(s => ({ code: s.code, title: s.title }));

module.exports = { esc, FAQ, defaultShape, renderExamPage, renderPricingPage, renderFaqPage, fallbackSubjects };
