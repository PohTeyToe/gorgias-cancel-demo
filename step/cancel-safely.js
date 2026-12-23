// Finishes a cancel in Shopify after the warehouse app has cancelled its side.
// It trusts the order's money, not the reply to the cancel, and it stops with a note when it can't finish.
import { READ_ORDER, CANCEL_ORDER, CANCEL_RESULT, REFUND_ORDER } from './operations.js'
import { writeNote } from './note.js'

const units = (amount) => Math.round(Number(amount) * 1000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function read(order) {
  const good = (kinds, status = 'SUCCESS') => order.transactions.filter((t) => kinds.includes(t.kind) && t.status === status)
  const charged = units(order.totalReceivedSet.shopMoney.amount)
  const refunded = units(order.totalRefundedSet.shopMoney.amount)
  const onHold = order.capturable ? good(['AUTHORIZATION', 'EMV_AUTHORIZATION']).reduce((n, t) => n + units(t.amountSet.shopMoney.amount), 0) : 0
  const refunding = good(['REFUND'], 'PENDING').length > 0
  const money = refunding ? 'refunding'
    : charged === 0 ? (order.capturable ? 'held' : 'released')
      : refunded >= charged ? 'refunded'
        : refunded > 0 ? 'partial' : 'owed'
  return {
    cancelled: Boolean(order.cancelledAt), money, charged, refunded, onHold,
    currency: order.currencyCode, oneCurrency: order.currencyCode === order.presentmentCurrencyCode,
    payments: good(['SALE', 'CAPTURE']),
  }
}

/**
 * @param shopify   (query, variables) => the parsed reply body. Throws when no usable reply came back.
 * @param mayRefund let the step send the refund itself when an order was cancelled without one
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
      return { said: said[0], id: data && pick(data).id }
    } catch {
      trail.push({ did, said: 'no reply' })
      return { lost: true }
    }
  }
  const finish = (done, seen, said) => ({ done, order: seen, trail, note: done ? null : writeNote(seen, said) })

  let order = await readOrder()
  if (!order) return finish(false, null)
  let said

  if (!order.cancelled) {
    const cancel = await send('cancel', CANCEL_ORDER, { orderId }, (d) => ({ id: d.orderCancel?.jobResult?.id, errors: d.orderCancel?.orderCancelUserErrors ?? [] }))
    said = cancel.said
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
  if (order.money !== 'owed' || !mayRefund || !order.oneCurrency || order.payments.length !== 1) return finish(false, order, said)

  // Nothing has gone back. Refund once. The same key makes Shopify treat a resend as the same refund,
  // and leaving allowOverRefunding alone means it won't send more than was paid.
  const [paid] = order.payments
  const input = {
    orderId, note: 'Refund for a cancelled order',
    transactions: [{ orderId, parentId: paid.id, gateway: paid.gateway, kind: 'REFUND', amount: paid.amountSet.shopMoney.amount }],
  }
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
