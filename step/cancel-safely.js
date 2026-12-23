// Finishes a cancel in Shopify after the warehouse app has cancelled its side.
// It trusts the order's money, not the reply to the cancel, and it stops with a note when it can't finish.
import { READ_ORDER, CANCEL_ORDER, CANCEL_RESULT, REFUND_ORDER, STAFF_NOTE } from './operations.js'
import { writeNote } from './note.js'

const units = (set) => Math.round(Number(set.presentmentMoney.amount) * 1000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const BUSY = ['refunding', 'settling']
const PAYMENTS = ['SALE', 'CAPTURE']
const HOLDS = ['AUTHORIZATION', 'EMV_AUTHORIZATION']
const NAMES = { REFUND: 'A refund', SALE: 'A payment', CAPTURE: 'A payment', AUTHORIZATION: 'A hold', EMV_AUTHORIZATION: 'A hold', VOID: 'A hold release' }

// Only two things are safe to act on: SUCCESS means it happened, FAILURE means it didn't.
// Anything else, and any record this step doesn't know, goes to a person.
export function read(order) {
  const all = order.transactions
  const happened = (kinds) => all.filter((t) => kinds.includes(t.kind) && t.status === 'SUCCESS')
  const sum = (list) => list.reduce((n, t) => n + units(t.amountSet), 0)
  const unsure = (kinds) => all.find((t) => kinds.includes(t.kind) && !['SUCCESS', 'FAILURE'].includes(t.status))
  const marked = (t) => t && `${NAMES[t.kind] ?? `A ${t.kind} record`} is marked ${t.status.toLowerCase().replaceAll('_', ' ')}.`

  const charged = units(order.totalReceivedSet), refunded = units(order.totalRefundedSet)
  const payments = happened(PAYMENTS), holds = happened(HOLDS)

  // A capture or a release ends the hold it names. If it names none, the amount has to match,
  // except that a release recorded as 0 ends the only hold. Anything less certain leaves the hold open.
  const open = [...holds]
  let strayRelease = false
  for (const t of happened(['CAPTURE', 'VOID'])) {
    const parent = t.parentTransaction?.id, value = units(t.amountSet)
    const i = open.findIndex((h) => (parent ? h.id === parent : units(h.amountSet) === value || (t.kind === 'VOID' && !value && holds.length === 1)))
    if (i >= 0) open.splice(i, 1)
    else if (t.kind === 'VOID') strayRelease = true
  }
  const onHold = sum(open)

  const refund = unsure(['REFUND']), payment = unsure(PAYMENTS)
  const odd = all.find((t) => !(t.kind in NAMES)) ?? unsure([...HOLDS, 'VOID']) ?? all.find((t) => t.kind === 'VOID' && t.status === 'FAILURE')
  const mismatch = all.length >= 50 ? 'There are too many payment records to check.'
    : sum(payments) !== charged || sum(happened(['REFUND'])) !== refunded ? 'The payment records don’t match the totals.'
      : refunded > charged ? 'More went back than was charged.'
        : strayRelease ? 'A release doesn’t match any hold.'
          : order.capturable && !onHold ? 'More could still be charged.' : null

  const [money, why] = refund ? ['refunding', marked(refund)]
    : payment ? ['settling', marked(payment)]
      : odd ? ['unclear', marked(odd)]
        : mismatch ? ['unclear', mismatch]
          : refunded === charged ? [onHold ? 'held' : charged ? 'refunded' : 'released']
            : [refunded ? 'partial' : 'owed']
  const cancelled = Boolean(order.cancelledAt)
  return {
    cancelled, money, why: why ?? null, charged, refunded, onHold, hadHold: holds.length > 0, payments,
    shopCurrency: order.currencyCode, currency: order.presentmentCurrencyCode, oneCurrency: order.currencyCode === order.presentmentCurrencyCode,
    // Did this step cancel it, now or in an earlier run? Then a full refund was already asked for.
    ours: cancelled && order.cancellation?.staffNote === STAFF_NOTE,
    unsigned: cancelled && !order.cancellation,
  }
}

/**
 * @param shopify   (query, variables) => the parsed reply body. Throws when no usable reply came back.
 * @param mayRefund let the step send a missing refund: the order is cancelled and nothing went back.
 *                  Cancelling an open order always asks Shopify for the full refund, as Cancel Shopify order does.
 * @param wait      pause between reads, in ms. Replaceable in tests.
 */
export async function cancelSafely({ orderId, shopify, mayRefund = false, wait = sleep, tries = 5, pause = 1500 }) {
  const trail = []

  // Reading is always safe to repeat.
  async function readOrder() {
    for (let i = 0; i < tries; i++) {
      try {
        const { data, errors } = await shopify(READ_ORDER, { id: orderId })
        if (!errors?.length && data) {
          if (!data.order) return null
          const seen = read(data.order)
          trail.push({ did: 'read', cancelled: seen.cancelled, money: seen.money })
          return seen
        }
      } catch { /* no reply, so read again */ }
      await wait(pause)
    }
    return null
  }
  async function readUntil(settled) {
    let seen = await readOrder()
    for (let i = 1; seen && !settled(seen) && i < tries; i++) {
      await wait(pause)
      seen = await readOrder()
    }
    return seen
  }
  // A lost reply is not a failure. The next read says what happened.
  async function send(did, query, variables, pick) {
    try {
      const { data, errors } = await shopify(query, variables)
      const said = [...(errors ?? []), ...(data ? pick(data).errors : [])].map((e) => e.message)
      trail.push({ did, said: said[0] ?? 'accepted' })
      return { said: said[0], id: data && pick(data).id, refused: Boolean(data && pick(data).errors.length) }
    } catch {
      trail.push({ did, said: 'no reply' })
      return { lost: true }
    }
  }
  let triedRefund = false
  const finish = (done, seen, said) => ({ done, order: seen, trail, note: done ? null : writeNote(seen, { said, triedRefund }) })

  let order = await readOrder()
  if (!order) return finish(false, null)
  let said

  if (!order.cancelled) {
    // Cancelling also refunds, so only cancel when no money has gone back and nothing is mid-way.
    if (BUSY.includes(order.money)) order = await readUntil((o) => !BUSY.includes(o.money))
    if (!order) return finish(false, null)
  }
  if (!order.cancelled) {
    if (order.refunded || !['owed', 'held', 'released'].includes(order.money)) return finish(false, order)
    const cancel = await send('cancel', CANCEL_ORDER, { orderId, staffNote: STAFF_NOTE }, (d) => ({ id: d.orderCancel?.jobResult?.id, errors: d.orderCancel?.orderCancelUserErrors ?? [] }))
    said = cancel.said
    // Unless Shopify refused it outright, count the refund as asked for, even if the job later reports an error.
    triedRefund = !cancel.refused
    // Accepted only means queued. Ask until Shopify says it ran.
    for (let i = 0; cancel.id && i < tries; i++) {
      await wait(pause)
      const job = await send('ask', CANCEL_RESULT, { id: cancel.id }, (d) => ({ id: d.node?.done, errors: d.node?.errors ?? [] }))
      said = job.said ?? said
      if (job.id) break
    }
    order = await readUntil((o) => o.cancelled)
    if (!order?.cancelled) return finish(false, order, said)
  }

  // The order is cancelled, by us or by someone else. A refund may still be on its way.
  said = undefined
  const settled = (o) => o.money === 'refunded' || o.money === 'released'
  if (!settled(order)) order = await readUntil(settled)
  if (!order) return finish(false, null)
  if (settled(order)) return finish(true, order)
  triedRefund ||= order.ours || order.unsigned
  if (order.money !== 'owed' || !mayRefund || triedRefund || !order.oneCurrency || order.onHold || order.payments.length !== 1) return finish(false, order, said)

  // Nothing has gone back. Refund once. For 24 hours the same key makes Shopify treat a resend as the same refund,
  // and leaving allowOverRefunding alone means it won't send more than was paid.
  // Only a lost reply is resent. Any error, such as "in progress", goes to a person if the money hasn't arrived.
  const [paid] = order.payments
  const input = {
    orderId, note: 'Refund for a cancelled order',
    transactions: [{ orderId, parentId: paid.id, gateway: paid.gateway, kind: 'REFUND', amount: paid.amountSet.presentmentMoney.amount }],
  }
  triedRefund = true
  for (let i = 0; i < 2; i++) {
    const refund = await send('refund', REFUND_ORDER, { input, key: `cancel-refund:${paid.id}` }, (d) => ({ id: d.refundCreate?.refund?.id, errors: d.refundCreate?.userErrors ?? [] }))
    said = refund.said
    order = await readUntil(settled)
    if (!order) return finish(false, null)
    if (settled(order)) return finish(true, order)
    if (!refund.lost || order.money !== 'owed') break
  }
  return finish(false, order, said)
}
