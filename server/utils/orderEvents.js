// Who hears about what when an order changes. Called after the order change
// has been saved; it never throws, so it cannot undo or fail that change.
const Claim = require('../models/Claim');
const { notify, postSystemMessage, peso } = require('./notify');
const { clockLabel } = require('./pickupExtension');

const PAID = ['proof_submitted', 'payment_confirmed', 'proof_rejected'];

function buyerLabel(claim) {
  if (claim.isNgoClaim && claim.claimantUserId?.organizationName) return claim.claimantUserId.organizationName;
  return claim.buyerName || 'A buyer';
}

async function orderEvent(claimId, event, { note = '', until = null, minutes = 15 } = {}) {
  try {
    const claim = await Claim.findById(claimId)
      .select('batchId merchantId claimantUserId isNgoClaim buyerName qty priceAtClaim totalPrice paymentMethod paymentStatus paymentReference cancelledAfterPayment pickupDeadline')
      .populate([{ path: 'batchId', select: 'itemName' }, { path: 'merchantId', select: 'storeName' }, { path: 'claimantUserId', select: 'organizationName' }])
      .lean();
    if (!claim) return;
    const merchantId = claim.merchantId?._id || claim.merchantId;
    const customerId = claim.claimantUserId?._id || claim.claimantUserId || null;
    const store = claim.merchantId?.storeName || 'The store';
    const item = claim.batchId?.itemName || 'rescued food';
    const qty = claim.qty || 1;
    const total = peso(claim.totalPrice || Number(claim.priceAtClaim || 0) * qty);
    const buyer = buyerLabel(claim);
    const paid = PAID.includes(claim.paymentStatus);
    const ref = claim.paymentReference ? ` (ref ${claim.paymentReference})` : '';
    const how = claim.paymentMethod === 'online' ? 'paying online' : claim.paymentMethod === 'free' || Number(claim.priceAtClaim || 0) === 0 ? 'free' : 'paying at the store';
    const ids = { claimId: claim._id };

    if (event === 'created') {
      await notify(merchantId, { type: 'order_new', title: 'New reservation', body: `${buyer} reserved ${qty}× ${item} · ${total}, ${how}.`, ...ids });
    } else if (event === 'proof') {
      await notify(merchantId, { type: 'payment_proof', title: 'Receipt to check', body: `${buyer} sent ${total} for ${qty}× ${item}${ref}. Check it in Payments.`, ...ids });
      await postSystemMessage(claim, `Receipt uploaded for ${total}${ref}.`, 'merchant');
    } else if (event === 'confirmed') {
      await notify(customerId, { type: 'payment_confirmed', title: 'Payment confirmed', body: `${store} confirmed your ${total} payment for ${item}. Show your pickup code at the store.`, ...ids });
      await postSystemMessage(claim, `${store} confirmed the ${total} payment.`, 'customer');
    } else if (event === 'rejected') {
      await notify(customerId, { type: 'payment_rejected', title: 'Payment not received', body: `${store}: ${note || 'They could not find your payment.'} Upload a new receipt or message the store.`, ...ids });
      await postSystemMessage(claim, `${store} marked the payment as not received: ${note || 'no note'}`, 'customer');
    } else if (event === 'cancelled') {
      await notify(merchantId, { type: 'order_cancelled', title: 'Reservation cancelled', body: `${buyer} cancelled ${qty}× ${item}.${claim.cancelledAfterPayment ? ` They had already paid ${total} online.` : ''} The portions are back on sale.`, ...ids });
      if (claim.cancelledAfterPayment) await postSystemMessage(claim, `Order cancelled after paying ${total} online${ref}. Any refund is between the buyer and ${store}.`, 'merchant');
    } else if (event === 'extended_by_buyer') {
      const at = clockLabel(until || claim.pickupDeadline);
      await notify(merchantId, { type: 'pickup_extended', title: `${buyer} needs ${minutes} more minutes`, body: `${qty}× ${item}: the pickup pass now ends at ${at}.`, ...ids });
      await postSystemMessage(claim, `${buyer} asked for ${minutes} more minutes. The pass now ends at ${at}.`);
    } else if (event === 'extended_by_store') {
      const at = clockLabel(until || claim.pickupDeadline);
      await notify(customerId, { type: 'pickup_extended', title: `${store} gave you more time`, body: `Your pass for ${item} now ends at ${at}.`, ...ids, link: '/?pass=open' });
      await postSystemMessage(claim, `${store} gave ${minutes} more minutes. The pass now ends at ${at}.`);
    } else if (event === 'paid_grace') {
      const at = clockLabel(until || claim.pickupDeadline);
      await notify(customerId, { type: 'pickup_extended', title: 'We held your paid order a little longer', body: `You paid for ${item}, so your pass now ends at ${at}. Hurry to ${store}.`, ...ids, link: '/?pass=open' });
      await notify(merchantId, { type: 'pickup_extended', title: 'Paid order is running late', body: `${buyer} paid ${total}${ref} for ${qty}× ${item}. Their pass now ends at ${at}.`, ...ids });
      await postSystemMessage(claim, `${buyer} paid but is running late, so the pass was extended once to ${at}.`);
    } else if (event === 'on_my_way') {
      await notify(merchantId, { type: 'pickup_extended', title: `${buyer} is on the way`, body: `${qty}× ${item} · pass ends at ${clockLabel(claim.pickupDeadline)}.`, ...ids });
      await postSystemMessage(claim, `${buyer} is on the way.`);
    } else if (event === 'expired') {
      await notify(customerId, { type: 'order_expired', title: 'Pickup time ended', body: paid ? `Your reservation for ${item} at ${store} ended. You paid ${total} online — message the store to sort it out.` : `Your reservation for ${item} at ${store} ended and the food went back on sale.`, ...ids });
      if (paid) {
        await notify(merchantId, { type: 'order_expired', title: 'Paid order not picked up', body: `${buyer} paid ${total} online${ref} but missed the pickup for ${qty}× ${item}. The portions went back on sale.`, ...ids });
        await postSystemMessage(claim, `Pickup time ended. ${buyer} paid ${total} online${ref}, and the portions went back on sale. Use this chat to arrange what happens next.`);
      }
    }
  } catch (error) {
    console.error(`Order event "${event}" failed:`, error.message);
  }
}

module.exports = { orderEvent };
