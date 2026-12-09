// GET /api/merchants/analytics?weeks=8 — a store's own numbers, week by week
// (Monday to Sunday, Philippine time): packs posted, reserved and picked up,
// sell-through, food rescued and earnings, plus the items that move best.
const mongoose = require('mongoose');
const Batch = require('../models/Batch');
const Claim = require('../models/Claim');
const ImpactEntry = require('../models/ImpactEntry');

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Manila has no daylight saving.
const DAY_MS = 24 * 60 * 60 * 1000;

// Monday 00:00 Philippine time of the week that contains `date`, as a UTC instant.
function weekStart(date) {
  const local = new Date(new Date(date).getTime() + MANILA_OFFSET_MS);
  const daysSinceMonday = (local.getUTCDay() + 6) % 7;
  const mondayLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysSinceMonday);
  return new Date(mondayLocal - MANILA_OFFSET_MS);
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
}

function buildWeeks(count, now) {
  const current = weekStart(now).getTime();
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(current - (count - 1 - index) * 7 * DAY_MS);
    return { weekStart: start, posted: 0, reserved: 0, pickedUp: 0, unclaimed: 0, foodKg: 0, earnings: 0 };
  });
}

function summarize({ batches, claims, impact, weeks: count, now }) {
  const weeks = buildWeeks(count, now);
  const indexOf = (date) => {
    const start = weekStart(date).getTime();
    return weeks.findIndex((week) => week.weekStart.getTime() === start);
  };
  for (const batch of batches) {
    const i = indexOf(batch.createdAt);
    if (i < 0) continue;
    weeks[i].posted += batch.quantity || 0;
    // Packs left when a listing closed were not rescued through SalbarKain.
    if (['expired', 'withdrawn', 'flagged'].includes(batch.status)) weeks[i].unclaimed += batch.remainingQty || 0;
  }
  for (const claim of claims) {
    const i = indexOf(claim.createdAt);
    if (i >= 0) weeks[i].reserved += claim.qty || 0;
    if (claim.status === 'completed' && claim.completedAt) {
      const j = indexOf(claim.completedAt);
      if (j >= 0) weeks[j].earnings += claim.totalPrice || 0;
    }
  }
  const items = new Map();
  for (const entry of impact) {
    const i = indexOf(entry.completedAt);
    if (i < 0) continue;
    weeks[i].pickedUp += entry.quantity || 0;
    weeks[i].foodKg += entry.foodKg || 0;
    const name = entry.itemName || 'Other';
    items.set(name, (items.get(name) || 0) + (entry.quantity || 0));
  }
  const rows = weeks.map((week) => ({
    weekStart: week.weekStart.toISOString(),
    posted: week.posted,
    reserved: week.reserved,
    pickedUp: week.pickedUp,
    unclaimed: week.unclaimed,
    sellThrough: week.posted ? Math.min(100, Math.round((week.pickedUp / week.posted) * 100)) : null,
    foodKg: round(week.foodKg),
    earnings: round(week.earnings, 2),
  }));
  const total = rows.reduce((sum, week) => ({
    posted: sum.posted + week.posted,
    reserved: sum.reserved + week.reserved,
    pickedUp: sum.pickedUp + week.pickedUp,
    unclaimed: sum.unclaimed + week.unclaimed,
    foodKg: sum.foodKg + week.foodKg,
    earnings: sum.earnings + week.earnings,
  }), { posted: 0, reserved: 0, pickedUp: 0, unclaimed: 0, foodKg: 0, earnings: 0 });
  const totals = {
    ...total,
    foodKg: round(total.foodKg),
    earnings: round(total.earnings, 2),
    sellThrough: total.posted ? Math.min(100, Math.round((total.pickedUp / total.posted) * 100)) : null,
  };
  const topItems = [...items.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, packs]) => ({ name, packs }));
  return { weeks: rows, totals, topItems };
}

async function storeAnalytics(req, res) {
  const requested = Number.parseInt(req.query.weeks, 10);
  const weeks = Number.isInteger(requested) ? Math.min(12, Math.max(4, requested)) : 8;
  const now = new Date();
  const since = new Date(weekStart(now).getTime() - (weeks - 1) * 7 * DAY_MS);
  const merchantId = new mongoose.Types.ObjectId(req.user.id);
  const [batches, claims, impact] = await Promise.all([
    Batch.find({ merchantId, createdAt: { $gte: since } }).select('createdAt quantity remainingQty status').limit(5000).lean(),
    Claim.find({ merchantId, $or: [{ createdAt: { $gte: since } }, { completedAt: { $gte: since } }] }).select('createdAt completedAt qty status totalPrice').limit(20000).lean(),
    ImpactEntry.find({ merchantId, completedAt: { $gte: since } }).select('completedAt quantity foodKg itemName').limit(20000).lean(),
  ]);
  res.set('Cache-Control', 'no-store').json({ success: true, data: summarize({ batches, claims, impact, weeks, now }) });
}

module.exports = { storeAnalytics, summarize, weekStart };
