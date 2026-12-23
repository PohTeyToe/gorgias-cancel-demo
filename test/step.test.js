import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildSchema, parse, validate } from 'graphql'
import { cancelSafely } from '../step/cancel-safely.js'
import { OPERATIONS } from '../step/operations.js'
import { createStore } from '../stand-in/store.js'
import { setups } from '../stand-in/run-case.js'

const sdl = readFileSync(new URL('../schema/shopify-2026-10.graphql', import.meta.url), 'utf8')

async function go({ store: options, before, client, mayRefund = false, times = 1 } = {}) {
  const store = createStore(sdl, options)
  before?.(store)
  const shopify = store.client(client?.(store))
  let result
  for (let i = 0; i < times; i++) result = await cancelSafely({ orderId: store.orderId, shopify, mayRefund, wait: async () => store.tick() })
  return { ...result, store, truth: store.truth(), calls: shopify.calls, sent: (name) => shopify.calls.filter((c) => c.name === name).length }
}
const cancelledUnpaid = (s) => s.cancel({ refund: false })

test('every request is valid against the saved Shopify schema, and a wrong one is caught', () => {
  const schema = buildSchema(sdl)
  for (const text of Object.values(OPERATIONS)) assert.deepEqual(validate(schema, parse(text)), [])
  assert.notEqual(validate(schema, parse(OPERATIONS.READ_ORDER.replace('totalRefundedSet', 'refundedTotal'))).length, 0)
})
test('no cancel error code means "already cancelled"', () => {
  const codes = Object.keys(buildSchema(sdl).getType('OrderCancelUserErrorCode').getValues().reduce((o, v) => ({ ...o, [v.name]: 1 }), {}))
  assert.equal(codes.length, 8)
  assert.ok(!codes.some((c) => /ALREADY|CANCEL/.test(c)))
})
test('open order: cancels once, waits for the job, and the customer is refunded', async () => {
  const r = await go({ store: { jobDelay: 3 } })
  assert.equal(r.done, true); assert.equal(r.truth.money, 'refunded'); assert.equal(r.sent('CancelOrder'), 1); assert.ok(r.sent('CancelResult') >= 3)
})
test('cancelled without a refund: asks a person, sends no change', async () => {
  const r = await go({ before: cancelledUnpaid })
  assert.equal(r.done, false); assert.equal(r.calls.filter((c) => c.change).length, 0)
  assert.deepEqual(r.note, { facts: ['$180 charged.', '$0 refunded.', 'The order says Cancelled.'], first: 'Refund $180 once.', said: null })
})
test('cancelled without a refund, allowed to refund: sends exactly one', async () => {
  const r = await go({ before: cancelledUnpaid, mayRefund: true })
  assert.equal(r.done, true); assert.equal(r.truth.refunded, 180); assert.equal(r.sent('RefundOrder'), 1)
})
test('ShipHero cancels between the read and the cancel: the refusal is not taken as the answer', async () => {
  const mid = (s) => ({ after: (call) => { if (call.n === 1) s.cancel({ refund: false }) } })
  const asks = await go({ client: mid })
  assert.equal(asks.sent('CancelOrder'), 1); assert.equal(asks.note.first, 'Refund $180 once.')
  const may = await go({ client: mid, mayRefund: true })
  assert.equal(may.done, true); assert.equal(may.truth.refunded, 180)
})
test('ShipHero cancels while our accepted cancel is still queued: our job fails, the money still decides', async () => {
  const r = await go({ store: { jobDelay: 2 }, client: (s) => ({ after: (call) => { if (call.name === 'CancelOrder') s.cancel({ refund: false }) } }) })
  assert.equal(r.done, false); assert.equal(r.note.first, 'Refund $180 once.'); assert.equal(r.truth.refunded, 0)
})
test('a refund already on its way is waited for, not repeated', async () => {
  const r = await go({ before: (s) => s.cancel({ refund: true, refundDelay: 3 }), mayRefund: true })
  assert.equal(r.done, true); assert.equal(r.sent('RefundOrder'), 0); assert.equal(r.truth.refunded, 180)
})
test('a refund that stays pending stops with "don’t send another"', async () => {
  const r = await go({ store: { fault: 'refund-stays-pending' }, before: cancelledUnpaid, mayRefund: true })
  assert.equal(r.done, false); assert.equal(r.sent('RefundOrder'), 1); assert.match(r.note.first, /Don’t send another/)
})
test('a refused refund stops, passes on what Shopify said, and is not resent', async () => {
  const r = await go({ store: { fault: 'refund-refused' }, before: cancelledUnpaid, mayRefund: true })
  assert.equal(r.done, false); assert.equal(r.sent('RefundOrder'), 1); assert.equal(r.note.first, 'Refund $180 once.'); assert.match(r.note.said, /refused/)
})
for (const fault of ['no-refund-permission', 'job-fails', 'job-never-ends']) test(`cancel can’t finish (${fault}): says the order is still open`, async () => {
  const r = await go({ store: { fault }, mayRefund: true })
  assert.equal(r.done, false); assert.equal(r.truth.cancelled, false); assert.equal(r.truth.refunded, 0)
  assert.ok(r.note.facts.includes('The order is still open.')); assert.equal(r.sent('RefundOrder'), 0); assert.equal(r.sent('CancelOrder'), 1)
})
test('a partial refund, two payments or two currencies go to a person', async () => {
  const partial = await go({ before: (s) => { s.refundBefore(60); s.cancel({ refund: false }) }, mayRefund: true })
  assert.match(partial.note.first, /only \$60 went back/); assert.equal(partial.sent('RefundOrder'), 0)
  for (const options of [{ payments: 2 }, { presentment: 'CAD' }]) {
    const r = await go({ store: options, before: cancelledUnpaid, mayRefund: true })
    assert.equal(r.done, false); assert.equal(r.sent('RefundOrder'), 0)
  }
})
test('Shopify never answers: the money is called unknown and nothing is changed', async () => {
  const r = await go({ client: () => ({ lose: () => true }), mayRefund: true })
  assert.equal(r.done, false); assert.match(r.note.facts[0], /money is unknown/); assert.equal(r.calls.filter((c) => c.change).length, 0)
})
test('lose any one reply, in any setup, sent once or twice: never more than one refund, and never a wrong note', async () => {
  let runs = 0
  for (const s of setups) for (const mayRefund of [false, true]) for (const times of [1, 2]) {
    const one = (n) => go({
      store: { payment: s.payment }, mayRefund, times,
      before: (st) => { if (s.first === 'shiphero' && s.cancelInShopify) st.cancel({ refund: s.refundSwitch }) },
      client: () => ({ lose: (c) => c.n === n }),
    })
    const total = (await one(0)).calls.length
    for (let n = 1; n <= total; n++) {
      const r = await one(n); runs++
      assert.ok(r.truth.refunded <= r.truth.received); assert.ok(r.sent('RefundOrder') <= 2)
      if (r.truth.money === 'owed') assert.equal(r.note?.first, 'Refund $180 once.')
      else assert.equal(r.done, true)
    }
  }
  assert.equal(runs, 269)
})
test('two copies of the step at once still refund once', async () => {
  const store = createStore(sdl); store.cancel({ refund: false })
  const run = () => cancelSafely({ orderId: store.orderId, shopify: store.client(), mayRefund: true, wait: async () => store.tick() })
  const both = await Promise.all([run(), run()])
  assert.ok(both.every((r) => r.done)); assert.equal(store.truth().refunded, 180)
})
test('someone refunds by hand just before the step does: Shopify’s default limit stops a second refund', async () => {
  const r = await go({ before: cancelledUnpaid, mayRefund: true, client: (s) => ({ after: (c) => { if (c.n === 6) s.refundBefore(180) } }) })
  assert.equal(r.sent('RefundOrder'), 1); assert.equal(r.truth.refunded, 180); assert.equal(r.done, true)
})
test('a refund request that never arrived is resent once, with the same key', async () => {
  let dropped = false
  const r = await go({ before: cancelledUnpaid, mayRefund: true, client: () => ({ drop: (c) => c.name === 'RefundOrder' && !dropped && (dropped = true) }) })
  const keys = r.calls.filter((c) => c.name === 'RefundOrder').map((c) => c.variables.key)
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(r.truth.refunded, 180); assert.equal(r.done, true)
})
