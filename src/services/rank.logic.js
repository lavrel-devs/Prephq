// Rank ladder: pure functions, no database.
const RANKS = [
  { name: 'Rookie', min: 0 },
  { name: 'Contender', min: 100 },
  { name: 'Scholar', min: 300 },
  { name: "Dean's List", min: 700 },
  { name: 'First Class', min: 1500 },
  { name: 'Valedictorian', min: 3000 },
];

const clean = (points) => Math.max(0, Math.floor(Number(points) || 0));
const indexFor = (points) => RANKS.filter((r) => clean(points) >= r.min).length - 1;

/** Everything a screen needs to show a student's rank. */
function rankInfo(points) {
  const p = clean(points), i = indexFor(p);
  const here = RANKS[i], next = RANKS[i + 1] || null;
  return {
    points: p,
    rank: here.name,
    level: i + 1,
    next: next && next.name,
    toNext: next ? next.min - p : 0,
    progress: next ? Math.floor(((p - here.min) / (next.min - here.min)) * 100) : 100,
    spare: p - here.min, // points that can be lost before a demotion
  };
}

/** Adds (or removes) points and says whether the rank moved. */
function applyPoints(points, delta) {
  const before = clean(points), after = clean(before + (Number(delta) || 0));
  const step = indexFor(after) - indexFor(before);
  return { points: after, change: step > 0 ? 'up' : step < 0 ? 'down' : null, rank: RANKS[indexFor(after)].name };
}

const DAILY_ANSWER_CAP = 50; // most points from correct answers in one day
const GOAL_QUESTIONS = 20;   // answer this many in a day to hit the goal
const GOAL_BONUS = 10;

const watDay = (now = Date.now()) => new Date(now + 60 * 60 * 1000).toISOString().slice(0, 10);

const MISSED_DAY_COST = 15;  // after one free day
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Takes off whatever missed days are still owed. Safe to run any number of times. */
function decay(state, day = watDay()) {
  const had = clean(state.rankPoints), done = clean(state.rankDecayed);
  if (!state.rankDay) return { rankPoints: had, rankDecayed: done };
  const due = Math.max(0, daysBetween(state.rankDay, day) - 2); // days missed so far, minus the free one
  return { rankPoints: clean(had - Math.max(0, due - done) * MISSED_DAY_COST), rankDecayed: Math.max(due, done) };
}

/** Rank as it stands today. status: 'new' | 'safe' | 'free' (can still skip) | 'risk' (skipping costs points). */
function rankView(state, day = watDay()) {
  const gap = state.rankDay ? daysBetween(state.rankDay, day) : null;
  const status = gap === null ? 'new' : gap <= 0 ? 'safe' : gap === 1 ? 'free' : 'risk';
  // days in a row with practice; still alive if the last one was today or yesterday
  const streakDays = gap !== null && gap <= 1 ? Math.max(1, clean(state.rankStreak)) : 0;
  return { ...rankInfo(decay(state, day).rankPoints), status, cost: MISSED_DAY_COST, streakDays };
}

/** Points from outside practice (contest prizes, referrals). Doesn't count as showing up. */
function grant(state, amount, day = watDay()) {
  const owed = decay(state, day);
  const moved = applyPoints(owed.rankPoints, amount);
  return { set: { rankPoints: moved.points, rankDecayed: owed.rankDecayed }, change: moved.change, rank: moved.rank };
}

/** What a finished quiz is worth, given what the student already earned today.
 *  `streakBonus` is the admin setting { enabled, milestoneDays, amount }. */
function earn(state, { answered, correct }, day = watDay(), streakBonus = null) {
  const sameDay = state.rankDay === day;
  const had = sameDay ? clean(state.rankDayPoints) : 0;
  const before = sameDay ? clean(state.rankDayAnswered) : 0;
  const fromAnswers = Math.min(clean(correct), clean(answered), Math.max(0, DAILY_ANSWER_CAP - had));
  const total = before + clean(answered);
  const goalHit = before < GOAL_QUESTIONS && total >= GOAL_QUESTIONS;
  const prior = Math.max(1, clean(state.rankStreak));
  const streak = sameDay ? prior : state.rankDay && daysBetween(state.rankDay, day) === 1 ? prior + 1 : 1;
  const milestone = !sameDay && streakBonus && streakBonus.enabled && streakBonus.milestoneDays > 0 && streak % streakBonus.milestoneDays === 0;
  const fromStreak = milestone ? clean(streakBonus.amount) : 0;
  const gained = fromAnswers + (goalHit ? GOAL_BONUS : 0) + fromStreak;
  const moved = applyPoints(decay(state, day).rankPoints, gained);
  return {
    set: { rankPoints: moved.points, rankDay: day, rankDayPoints: had + fromAnswers, rankDayAnswered: total, rankDecayed: 0, rankStreak: streak },
    result: { gained, goalHit, streakPoints: fromStreak, streakDays: streak, change: moved.change, ...rankInfo(moved.points), status: 'safe', cost: MISSED_DAY_COST },
  };
}

/** Orders students by today's points. Equal points share a place (1, 1, 3). `meId` need not be listed. */
function standings(students, meId, limit = 50, day = watDay()) {
  const scored = students
    .map((s) => ({ student: s, isMe: s.matric === meId, points: decay(s, day).rankPoints }))
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points || a.student.matric.localeCompare(b.student.matric));
  scored.forEach((r, i) => {
    r.position = i && r.points === scored[i - 1].points ? scored[i - 1].position : i + 1;
    r.rank = rankInfo(r.points).rank;
  });
  return { top: scored.slice(0, limit), all: scored };
}

/** Where one student sits among the listed ones, whether or not they are listed themselves. */
function placeOf(all, points) {
  if (!(points > 0)) return { position: null, toPass: null };
  const ahead = all.filter((r) => !r.isMe && r.points > points);
  return {
    position: ahead.length + 1,
    toPass: ahead.length ? ahead[ahead.length - 1].points - points + 1 : null,
  };
}

module.exports = { grant, standings, placeOf, RANKS, MISSED_DAY_COST, decay, rankView, DAILY_ANSWER_CAP, GOAL_QUESTIONS, GOAL_BONUS, rankInfo, applyPoints, watDay, earn };
