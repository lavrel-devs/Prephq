const { rankView, watDay } = require('./rank.logic');

const DAY_MS = 24 * 60 * 60 * 1000;

function nextWatDay(day) {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** Returns a reminder snapshot only for eligible university-track students. */
function rankWarningFor(student, day = watDay()) {
  if (!student || student.track === 'secondary' || student.rankDay === day) return null;

  const current = rankView(student, day);
  if (current.points <= 0) return null;
  if (current.status === 'free') {
    return { kind: 'free', day, rank: current.rank, points: current.points };
  }
  if (current.status !== 'risk') return null;

  // Project the skipped-day result through rankView too, rather than duplicating decay or rank thresholds.
  const afterSkippedDay = rankView(student, nextWatDay(day));
  const demotion = afterSkippedDay.rank !== current.rank;
  return {
    kind: 'risk', day, rank: current.rank, points: current.points,
    cost: current.cost, demotion, destinationRank: demotion ? afterSkippedDay.rank : null,
  };
}

function formatEmailRankWarning(warning) {
  if (!warning) return '';
  if (warning.kind === 'free') {
    return `Rank snapshot: ${warning.day} WAT. This email may arrive late.\nYou could skip ${warning.day} WAT without losing points, but doing so would use your one free missed day.\nIf you completed practice on ${warning.day} WAT after this snapshot, this warning no longer applies. Check your dashboard for your current rank.`;
  }
  return `Rank snapshot: ${warning.day} WAT. This email may arrive late.\nWhen this snapshot was taken, your rank was at risk. Practising on ${warning.day} WAT would prevent the next ${warning.cost}-point missed-day deduction.${warning.demotion ? ` Skipping that day would lower your rank from ${warning.rank} to ${warning.destinationRank}.` : ''}\nIf you completed practice on ${warning.day} WAT after this snapshot, this warning no longer applies. Check your dashboard for your current rank.`;
}

function formatTelegramRankWarning(warning) {
  if (!warning) return '';
  if (warning.kind === 'free') {
    return `\n\n<b>Rank check — ${warning.day} WAT snapshot</b>\nYou can skip ${warning.day} WAT without losing points, but doing so uses your one free missed day.\nIf you practised later on ${warning.day} WAT, this warning no longer applies.`;
  }
  return `\n\n<b>Rank warning — ${warning.day} WAT snapshot</b>\nPractising on ${warning.day} WAT prevents the next ${warning.cost}-point missed-day deduction.${warning.demotion ? ` Skipping that day would lower your rank from ${warning.rank} to ${warning.destinationRank}.` : ''}\nIf you practised later on ${warning.day} WAT, this warning no longer applies.`;
}

module.exports = { rankWarningFor, formatEmailRankWarning, formatTelegramRankWarning };
