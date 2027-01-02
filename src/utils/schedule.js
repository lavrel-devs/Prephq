// Flashcard scheduling with FSRS (ts-fsrs), shared by the website and Telegram.
const { fsrs, createEmptyCard, Rating, State } = require('ts-fsrs');

const scheduler = fsrs();
const RATINGS = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]; // our quality 0-3

// Turn a saved progress row into an FSRS card.
function toCard(p, now) {
  const card = createEmptyCard(now);
  if (p.stability) {
    return { ...card, stability: p.stability, difficulty: p.difficulty, state: p.state, reps: p.repetitions, lapses: p.lapses,
      learning_steps: p.learningSteps, scheduled_days: p.interval, due: p.dueDate, last_review: p.lastReviewed || now };
  }
  // A card reviewed under the old system keeps roughly the spacing it had already earned.
  if (p.lastReviewed && p.repetitions > 0) {
    return { ...card, stability: Math.max(p.interval, 0.5), difficulty: 5, state: State.Review, reps: p.repetitions,
      scheduled_days: p.interval, due: p.dueDate, last_review: p.lastReviewed };
  }
  return card;
}

// Apply one self-rating to the row. The caller saves it.
function applyReview(p, quality, now = new Date()) {
  const { card } = scheduler.next(toCard(p, now), now, RATINGS[quality]);
  Object.assign(p, {
    stability: card.stability, difficulty: card.difficulty, state: card.state, lapses: card.lapses,
    learningSteps: card.learning_steps, repetitions: card.reps, interval: card.scheduled_days,
    dueDate: card.due, lastReviewed: now, lastQuality: quality,
  });
  return p;
}

module.exports = { applyReview };
