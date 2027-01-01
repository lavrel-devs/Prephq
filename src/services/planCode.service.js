const events = require('../addons/events');
const PlanCode = require('../models/PlanCode');
const Giveaway = require('../models/Giveaway');
const Student = require('../models/Student');
const Payment = require('../models/Payment');
const SupportRequest = require('../models/SupportRequest');
const { generateCode } = require('../utils/codeGen');
const { isPremiumActive, resolvePlanDays, planText } = require('./entitlements.service');
const { notify } = require('./notification.service');

class CodeError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }

// "x7k2 9qmp 4rbt", "X7K29QMP4RBT" and "X7K2-9QMP-4RBT" are all the same code.
function normalizeCode(raw) {
  const c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 12 ? `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}` : c;
}

// Admin side: make `quantity` fresh codes for one plan.
async function createCodes({ plan, customDays, quantity = 1, forMatric = '', note = '', amount = 0, requestCode = '', createdBy = '' }) {
  const { days, error } = resolvePlanDays(plan, customDays);
  if (error) throw new CodeError(400, error);
  const qty = Math.min(Math.max(parseInt(quantity, 10) || 1, 1), 50);
  const bound = String(forMatric || '').trim().toUpperCase();
  if (bound && qty > 1) throw new CodeError(400, 'A code for one specific student can only be made one at a time');
  if (bound && !(await Student.exists({ matric: bound }))) throw new CodeError(404, 'No student has that matric number');
  const paid = Number(amount);
  const out = [];
  for (let i = 0; i < qty; i++) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        out.push(await PlanCode.create({
          code: generateCode(), plan, days, forMatric: bound, note: String(note || '').slice(0, 200),
          amount: Number.isFinite(paid) && paid > 0 ? paid : 0, requestCode: String(requestCode || ''), createdBy,
        }));
        break;
      } catch (e) { if (e.code !== 11000 || attempt === 4) throw e; }  // 11000 = collision, draw another
    }
  }
  return out;
}

// Student side: redeem a code on my own account. The code is claimed with one atomic update FIRST (so two
// taps / two devices can't both win), the plan is applied next, and the code is handed back if that fails.
async function redeemCode(matric, raw) {
  const code = normalizeCode(raw);
  if (code.length < 8) throw new CodeError(400, 'Enter your activation code');

  const doc = await PlanCode.findOne({ code });
  if (!doc && await Giveaway.exists({ code })) return redeemGiveaway(matric, code);
  if (!doc) throw new CodeError(404, "That code isn't valid. Check it and try again.", 'CODE_INVALID');
  if (doc.status === 'used') throw new CodeError(409, 'This code has already been used.', 'CODE_USED');
  if (doc.status === 'revoked') throw new CodeError(410, 'This code is no longer active. Ask support for a new one.', 'CODE_REVOKED');
  if (doc.forMatric && doc.forMatric !== matric) throw new CodeError(403, 'This code was issued to a different account.', 'CODE_OTHER_ACCOUNT');

  const student = await Student.findOne({ matric });
  if (!student) throw new CodeError(404, 'Student not found');
  const active = isPremiumActive(student);
  if (active && student.premiumPlan === 'lifetime') throw new CodeError(409, 'You already have Premium Lifetime — nothing to add.', 'ALREADY_LIFETIME');
  if (active && !student.tierExpiresAt) throw new CodeError(409, 'Your Premium has no expiry date, so this code is not needed. Contact support if this looks wrong.', 'ALREADY_PERMANENT');

  const claimed = await PlanCode.findOneAndUpdate(
    { _id: doc._id, status: 'unused' },
    { status: 'used', usedBy: matric, usedAt: new Date() },
    { new: true },
  );
  if (!claimed) throw new CodeError(409, 'This code has already been used.', 'CODE_USED');

  let expiresAt = null;
  try {
    if (claimed.plan !== 'lifetime') {
      // Renewing while Premium is still running adds the days on top of what's left instead of resetting it.
      const now = Date.now();
      const base = active && new Date(student.tierExpiresAt).getTime() > now ? new Date(student.tierExpiresAt).getTime() : now;
      expiresAt = new Date(base + claimed.days * 86400000);
    }
    await Student.updateOne({ matric }, { tier: 'premium', premiumPlan: claimed.plan, tierExpiresAt: expiresAt });
  } catch (e) {
    await PlanCode.updateOne({ _id: claimed._id, usedBy: matric }, { status: 'unused', usedBy: '', usedAt: null }).catch(() => {});
    throw e;
  }

  events.emit('plan.granted', { matric, plan: claimed.plan, expiresAt, source: 'code' });

  // Bookkeeping that must never undo the upgrade.
  const label = planText(claimed.plan, claimed.days);
  try {
    if (claimed.amount > 0) await Payment.create({ matric, name: student.name, amount: claimed.amount, method: 'other', reference: claimed.code, note: `Premium ${label} (activation code)`, status: 'confirmed' });
    if (claimed.requestCode) await SupportRequest.updateOne({ code: claimed.requestCode, status: 'open' }, { status: 'resolved', resolvedBy: 'student (activation code)', resolvedAt: new Date(), resolutionNote: `Activation code redeemed — Premium ${label}` });
    await notify({ matric, type: 'announcement', title: '⭐ Premium activated', message: `Your Premium ${label} plan is now active.` });
  } catch (e) { console.error('[plan-code] post-redeem bookkeeping failed:', e.message); }

  return { plan: claimed.plan, label, days: claimed.days, lifetime: claimed.plan === 'lifetime', tierExpiresAt: expiresAt };
}

// ── Giveaway codes: one code, many winners, once per student ──
async function createGiveaway({ code, days, maxUses, validDays = 7, note = '', createdBy = '' }) {
  const int = v => (Number.isInteger(Number(v)) ? Number(v) : NaN);
  if (!(int(days) >= 1 && int(days) <= 90)) throw new CodeError(400, 'Premium days must be from 1 to 90');
  if (!(int(maxUses) >= 1 && int(maxUses) <= 1000)) throw new CodeError(400, 'Winners must be from 1 to 1000');
  if (!(int(validDays) >= 1 && int(validDays) <= 90)) throw new CodeError(400, 'The code can stay open from 1 to 90 days');
  const word = String(code || '').trim() ? normalizeCode(code) : normalizeCode(generateCode());
  const letters = word.replace(/-/g, '');
  if (letters.length < 8 || letters.length > 16) throw new CodeError(400, 'Use 8 to 16 letters and numbers');
  if (await PlanCode.exists({ code: word }) || await Giveaway.exists({ code: word })) throw new CodeError(409, 'That code already exists');
  return Giveaway.create({ code: word, days: int(days), maxUses: int(maxUses), expiresAt: new Date(Date.now() + int(validDays) * 86400000), note: String(note).slice(0, 200), createdBy });
}

async function redeemGiveaway(matric, code) {
  const g = await Giveaway.findOne({ code });
  if (g.revoked || g.expiresAt <= new Date()) throw new CodeError(410, 'This giveaway has ended.', 'CODE_REVOKED');
  if (g.redeemedBy.includes(matric)) throw new CodeError(409, 'You have already used this code.', 'CODE_USED');
  const student = await Student.findOne({ matric });
  if (!student) throw new CodeError(404, 'Student not found');
  const active = isPremiumActive(student);
  if (active && (student.premiumPlan === 'lifetime' || !student.tierExpiresAt)) throw new CodeError(409, 'You already have Premium with no end date.', 'ALREADY_PERMANENT');

  // one atomic update, so the winner limit holds even when everyone taps at once
  const claimed = await Giveaway.findOneAndUpdate(
    { _id: g._id, revoked: false, used: { $lt: g.maxUses }, redeemedBy: { $ne: matric } },
    { $inc: { used: 1 }, $push: { redeemedBy: matric } }, { new: true },
  );
  if (!claimed) throw new CodeError(409, 'All the winning spots have been taken.', 'CODE_USED');

  const now = Date.now();
  const base = active ? Math.max(now, new Date(student.tierExpiresAt).getTime()) : now;
  const expiresAt = new Date(base + g.days * 86400000);
  try { await Student.updateOne({ matric }, { tier: 'premium', premiumPlan: 'custom', tierExpiresAt: expiresAt }); }
  catch (e) { await Giveaway.updateOne({ _id: g._id }, { $inc: { used: -1 }, $pull: { redeemedBy: matric } }).catch(() => {}); throw e; }

  events.emit('plan.granted', { matric, plan: 'custom', expiresAt, source: 'giveaway' });
  const label = planText('custom', g.days);
  await notify({ matric, type: 'announcement', title: '🎁 Giveaway won', message: `Your Premium ${label} is now active.` }).catch(e => console.error('[giveaway] notify failed:', e.message));
  return { plan: 'custom', label, days: g.days, lifetime: false, tierExpiresAt: expiresAt };
}

module.exports = { CodeError, normalizeCode, createCodes, redeemCode, createGiveaway };
