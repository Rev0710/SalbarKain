// One-time catch-up, safe to run on every start: listing reports that were saved
// on the listing itself (Batch.reportLogs) before the Reports queue existed, or
// before reports remembered the reporter's device, get a matching Report. That
// puts them in the admin team's queue and lets the reporter see them in My reports.
const Batch = require('../models/Batch');
const Report = require('../models/Report');
const User = require('../models/User');

const WINDOW_DAYS = 60;

async function backfillListingReports({ now = new Date() } = {}) {
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  let created = 0; let linked = 0;
  try {
    const batches = await Batch.find({ 'reportLogs.0': { $exists: true }, updatedAt: { $gte: since } })
      .select('+reportLogs merchantId itemName').limit(2000).lean();
    if (!batches.length) return { created, linked };
    const storeIds = [...new Set(batches.map((batch) => String(batch.merchantId)))];
    const stores = new Map((await User.find({ _id: { $in: storeIds } }).select('storeName name').lean()).map((store) => [String(store._id), store]));
    for (const batch of batches) {
      for (const entry of batch.reportLogs || []) {
        if (!entry?.deviceToken || !entry.reportedAt || new Date(entry.reportedAt) < since) continue;
        if (await Report.exists({ batchId: batch._id, reporterDeviceHash: entry.deviceToken })) continue;
        // A report saved by the first version of the queue (no device remembered):
        // the same listing, reason and time.
        const at = new Date(entry.reportedAt).getTime();
        const earlier = await Report.findOne({
          kind: 'listing', batchId: batch._id, reason: entry.reasonType,
          $or: [{ reporterDeviceHash: '' }, { reporterDeviceHash: { $exists: false } }],
          createdAt: { $gte: new Date(at - 2 * 60 * 1000), $lte: new Date(at + 2 * 60 * 1000) },
        }).select('_id').lean();
        if (earlier) {
          await Report.updateOne({ _id: earlier._id }, { $set: { reporterDeviceHash: entry.deviceToken } });
          linked += 1;
          continue;
        }
        const store = stores.get(String(batch.merchantId));
        await Report.create({
          kind: 'listing', reason: entry.reasonType, note: entry.note || '', photoUrl: entry.photoUrl || '',
          merchantId: batch.merchantId, storeName: store?.storeName || store?.name || '',
          batchId: batch._id, itemName: batch.itemName || '',
          reporterRole: 'guest', verifiedClaimer: Boolean(entry.isVerifiedClaimer),
          reporterDeviceHash: entry.deviceToken,
          status: entry.dismissed ? 'dismissed' : 'open',
          createdAt: entry.reportedAt,
        });
        created += 1;
      }
    }
    if (created || linked) console.log(`Reports catch-up: ${created} added to the queue, ${linked} matched to their device.`);
  } catch (error) {
    console.error('Reports catch-up failed:', error.message);
  }
  return { created, linked };
}

module.exports = { backfillListingReports };
