// Finishes a cancel in Shopify after the warehouse app has cancelled its side.
// It trusts the order's money, not the reply to the cancel, and it stops with a note when it can't finish.
import { READ_ORDER, CANCEL_ORDER, CANCEL_RESULT, REFUND_ORDER } from './operations.js'
import { writeNote } from './note.js'

const units = (amount) => Math.round(Number(amount) * 1000)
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
  const sum = (list) => list.reduce((n, t) => n + units(t.amountSet.shopMoney.amount), 0)
  const unsure = (kinds) => all.find((t) => kinds.includes(t.kind) && !['SUCCESS', 'FAILURE'].includes(t.status))
  const marked = (t) => t && `${NAMES[t.kind] ?? `A ${t.kind} record`} is marked ${t.status.toLowerCase().replaceAll('_', ' ')}.`

  const charged = units(order.totalReceivedSet.shopMoney.amount)
  const refunded = units(order.totalRefundedSet.shopMoney.amount)
  const payments = happened(PAYMENTS), holds = happened(HOLDS)
  const hadHold = holds.length > 0

  const refund = unsure(['REFUND']), payment = unsure(PAYMENTS)
  const odd = all.find((t) => !(t.kind in NAMES)) ?? unsure([...HOLDS, 'VOID']) ?? all.find((t) => t.kind === 'VOID' && t.status === 'FAILURE')
  const mismatch = all.length >= 50 ? 'There are too many payment records to check.'
    : sum(payments) !== charged || sum(happened(['REFUND'])) !== refunded ? 'The payment records don’t match the totals.'
      : refunded > charged ? 'More went back than was charged.'
        : charged && order.capturable ? 'More could still be charged.' : null

  const [money, why] = refund ? ['refunding', marked(refund)]
    : payment ? ['settling', marked(payment)]
      : odd ? ['unclear', marked(odd)]
        : mismatch ? ['unclear', mismatch]
          : charged === 0 ? [order.capturable || happened(['VOID']).length < holds.length ? 'held' : 'released']
            : [refunded === charged ? 'refunded' : refunded > 0 ? 'partial' : 'owed']
  return {
    cancelled: Boolean(order.cancelledAt), money, why: why ?? null, charged, refunded, hadHold, onHold: sum(holds),
    currency: order.currencyCode, oneCurrency: order.currencyCode === order.presentmentCurrencyCode, payments,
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
    if (!['owed', 'held', 'released'].includes(order.money)) return finish(false, order)
    const cancel = await send('cancel', CANCEL_ORDER, { orderId }, (d) => ({ id: d.orderCancel?.jobResult?.id, errors: d.orderCancel?.orderCancelUserErrors ?? [] }))
    said = cancel.said
    // Unless Shopify clearly refused, our cancel may have sent the refund already.
    triedRefund = !cancel.refused
    // Accepted only means queued. Ask until Shopify says it ran.
    for (let i = 0; cancel.id && i < tries; i++) {
      await wait(pause)
      const job = await send('ask', CANCEL_RESULT, { id: cancel.id }, (d) => ({ id: d.node?.done, errors: d.node?.errors ?? [] }))
      said = job.said ?? said
      if (job.id) { triedRefund = !job.refused; break }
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
  if (order.money !== 'owed' || !mayRefund || triedRefund || !order.oneCurrency || order.payments.length !== 1) return finish(false, order, said)

  // Nothing has gone back. Refund once. For 24 hours the same key makes Shopify treat a resend as the same refund,
  // and leaving allowOverRefunding alone means it won't send more than was paid.
  // Only a lost reply is resent. Any error, such as "in progress", goes to a person if the money hasn't arrived.
  const [paid] = order.payments
  const input = {
    orderId, note: 'Refund for a cancelled order',
    transactions: [{ orderId, parentId: paid.id, gateway: paid.gateway, kind: 'REFUND', amount: paid.amountSet.shopMoney.amount }],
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
