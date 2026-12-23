import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildSchema, parse, validate } from 'graphql'
import { cancelSafely } from '../step/cancel-safely.js'
import { OPERATIONS, STAFF_NOTE } from '../step/operations.js'
import { createStore } from '../stand-in/store.js'
import { graphqlEngine } from '../stand-in/graphql-engine.js'
import { pageEngine } from '../stand-in/page-engine.js'
import { METHODS, cases, runCase, setups } from '../stand-in/run-case.js'
import { random } from '../evidence/random.mjs'
import { view } from '../src/view.js'

const sdl = readFileSync(new URL('../schema/shopify-2026-10.graphql', import.meta.url), 'utf8')

async function go({ store: options, before, client, mayRefund = false, times = 1 } = {}) {
  const store = createStore(graphqlEngine, options)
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
test('ShipHero cancels while our accepted cancel is still queued: our job fails, a person checks the money', async () => {
  const r = await go({ store: { jobDelay: 2 }, client: (s) => ({ after: (call) => { if (call.name === 'CancelOrder') s.cancel({ refund: false }) } }) })
  assert.equal(r.done, false); assert.equal(r.note.first, 'Check if the $180 refund went through. If not, refund once.'); assert.equal(r.truth.refunded, 0)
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
  assert.equal(r.done, false); assert.equal(r.sent('RefundOrder'), 1); assert.equal(r.note.first, 'Check if the $180 refund went through. If not, refund once.'); assert.match(r.note.said, /refused/)
})
for (const fault of ['no-refund-permission', 'job-fails', 'job-never-ends']) test(`cancel can’t finish (${fault}): says the order is still open`, async () => {
  const r = await go({ store: { fault }, mayRefund: true })
  assert.equal(r.done, false); assert.equal(r.truth.cancelled, false); assert.equal(r.truth.refunded, 0)
  assert.ok(r.note.facts.includes('The order is still open.')); assert.equal(r.sent('RefundOrder'), 0); assert.equal(r.sent('CancelOrder'), 1)
})
test('a partial refund, two payments or two currencies go to a person', async () => {
  const partial = await go({ before: (s) => { s.refundByHand(60); s.cancel({ refund: false }) }, mayRefund: true })
  assert.match(partial.note.first, /only \$60 went back/); assert.equal(partial.sent('RefundOrder'), 0)
  for (const options of [{ payments: [{ amount: 90 }, { amount: 90 }] }, { presentment: 'CAD' }]) {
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
  assert.equal(runs, 161)
})
test('two copies of the step at once still refund once', async () => {
  const store = createStore(graphqlEngine); store.cancel({ refund: false })
  const run = () => cancelSafely({ orderId: store.orderId, shopify: store.client(), mayRefund: true, wait: async () => store.tick() })
  const both = await Promise.all([run(), run()])
  assert.ok(both.every((r) => r.done)); assert.equal(store.truth().refunded, 180)
})
test('someone refunds by hand just before the step does: Shopify’s default limit stops a second refund', async () => {
  const r = await go({ before: cancelledUnpaid, mayRefund: true, store: { limit: true }, client: (s) => ({ after: (c) => { if (c.n === 6) s.refundByHand(180) } }) })
  assert.equal(r.sent('RefundOrder'), 1); assert.equal(r.truth.refunded, 180); assert.equal(r.done, true)
})
test('a refund request that never arrived is resent once, with the same key', async () => {
  let dropped = false
  const r = await go({ before: cancelledUnpaid, mayRefund: true, client: () => ({ drop: (c) => c.name === 'RefundOrder' && !dropped && (dropped = true) }) })
  const keys = r.calls.filter((c) => c.name === 'RefundOrder').map((c) => c.variables.key)
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(r.truth.refunded, 180); assert.equal(r.done, true)
})

// Every combination of the page's switches.
const on = [true, false]
test('money switch: my step sends a separate refund only when it is on and the order was cancelled with nothing back', async () => {
  let sent = 0
  for (const payment of ['charged', 'hold']) for (const cancelInShopify of on) for (const refundSwitch of on) for (const first of ['shiphero', 'step']) for (const mayRefund of on) {
    const r = await runCase(graphqlEngine, mayRefund ? 'mayRefund' : 'asksFirst', { payment, cancelInShopify, refundSwitch, first })
    const names = r.calls.map((c) => c.name)
    const missing = payment === 'charged' && cancelInShopify && !refundSwitch && first === 'shiphero'
    const where = JSON.stringify({ payment, cancelInShopify, refundSwitch, first, mayRefund })
    assert.equal(names.filter((n) => n === 'RefundOrder').length, missing && mayRefund ? 1 : 0, where)
    // An order that is still open gets the documented cancel, which asks for the full refund, whatever the switch says.
    assert.equal(names.includes('CancelOrder'), !(cancelInShopify && first === 'shiphero'), where)
    assert.equal(r.note?.first ?? null, missing && !mayRefund ? 'Refund $180 once.' : null, where)
    assert.equal(r.truth.money, missing && !mayRefund ? 'owed' : payment === 'hold' ? 'released' : 'refunded', where)
    if (names.includes('RefundOrder')) sent++
  }
  assert.equal(sent, 1)
})

// One order that never changes, to put any payment record in front of the step.
const usd = (n) => ({ presentmentMoney: { amount: n.toFixed(2) } })
async function look(records, { cancelled = true, received = 0, refunded = 0, capturable = false, currency = 'USD', cancellation = { staffNote: null } } = {}) {
  const calls = []
  const order = {
    id: 'o', cancelledAt: cancelled ? 'then' : null, cancellation: cancelled ? cancellation : null, capturable, currencyCode: 'USD', presentmentCurrencyCode: currency, totalReceivedSet: usd(received), totalRefundedSet: usd(refunded),
    transactions: records.map(([kind, status, value = 180, parent = null], i) => ({ id: `t${i}`, parentTransaction: parent === null ? null : { id: `t${parent}` }, kind, status, gateway: 'g', amountSet: usd(value) })),
  }
  const r = await cancelSafely({ orderId: 'o', mayRefund: true, wait: async () => {}, shopify: async (query) => {
    const name = /\b(?:query|mutation) (\w+)/.exec(query)[1]
    calls.push(name)
    return { data: { order, orderCancel: { jobResult: null, orderCancelUserErrors: [{ message: 'refused' }] }, refundCreate: { refund: null, userErrors: [{ message: 'refused' }] } } }
  } })
  return { ...r, changes: calls.filter((c) => c !== 'OrderMoney') }
}
const enums = (name) => buildSchema(sdl).getType(name).getValues().map((v) => v.name)

test('a refund marked anything but success or failure is never followed by another', async () => {
  for (const status of enums('OrderTransactionStatus').filter((s) => !['SUCCESS', 'FAILURE'].includes(s))) for (const cancelled of on) {
    const r = await look([['SALE', 'SUCCESS'], ['REFUND', status]], { received: 180, cancelled })
    assert.deepEqual(r.changes, [], status); assert.equal(r.done, false); assert.match(r.note.first, /Don’t send another/)
  }
})
test('a payment that hasn’t settled is never called "nothing charged, hold gone"', async () => {
  for (const kind of ['SALE', 'CAPTURE']) for (const status of ['PENDING', 'AWAITING_RESPONSE', 'UNKNOWN', 'ERROR']) for (const cancelled of on) {
    const r = await look([[kind, status]], { cancelled })
    assert.deepEqual(r.changes, []); assert.equal(r.done, false); assert.match(r.note.first, /Don’t refund yet/); assert.ok(!r.note.facts.some((f) => /hold is gone/.test(f)))
  }
})
test('every transaction kind and status in Shopify’s schema, beside a paid order and alone', async () => {
  const acts = [], finishes = []
  for (const kind of enums('OrderTransactionKind')) for (const status of enums('OrderTransactionStatus')) {
    const good = status === 'SUCCESS'
    const paid = ['SALE', 'CAPTURE'].includes(kind) && good ? 180 : 0
    const beside = await look([['SALE', 'SUCCESS'], [kind, status]], { received: 180 + paid, refunded: kind === 'REFUND' && good ? 180 : 0 })
    if (beside.changes.length) acts.push(`${kind} ${status}`)
    const alone = await look([[kind, status]], { received: paid })
    if (alone.done) finishes.push(`${kind} ${status}`)
  }
  // It only refunds when the extra record clearly didn't happen.
  assert.deepEqual(acts.sort(), ['AUTHORIZATION FAILURE', 'CAPTURE FAILURE', 'EMV_AUTHORIZATION FAILURE', 'REFUND FAILURE', 'SALE FAILURE'])
  // Alone, it only calls an order settled when nothing was taken.
  assert.deepEqual(finishes.sort(), ['AUTHORIZATION FAILURE', 'CAPTURE FAILURE', 'EMV_AUTHORIZATION FAILURE', 'REFUND FAILURE', 'SALE FAILURE'])
})
test('records that don’t add up go to a person', async () => {
  const cases = [
    [[['SALE', 'SUCCESS']], { received: 200 }],
    [[['SALE', 'SUCCESS'], ['REFUND', 'SUCCESS', 60]], { received: 180 }],
    [[['SALE', 'SUCCESS'], ['REFUND', 'SUCCESS'], ['REFUND', 'SUCCESS']], { received: 180, refunded: 360 }],
    [[['CAPTURE', 'SUCCESS', 60]], { received: 60, capturable: true }],
    [[['AUTHORIZATION', 'SUCCESS'], ['SALE', 'NEW_STATUS']], {}],
  ]
  for (const [records, order] of cases) { const r = await look(records, order); assert.deepEqual(r.changes, []); assert.equal(r.done, false) }
  const held = await look([['AUTHORIZATION', 'SUCCESS']])
  assert.equal(held.done, false); assert.match(held.note.facts[1], /may still be on hold/)
})
test('an open order that already had money back is not cancelled, because cancelling refunds too', async () => {
  for (const refunded of [60, 180]) {
    const r = await look([['SALE', 'SUCCESS'], ['REFUND', 'SUCCESS', refunded]], { cancelled: false, received: 180, refunded })
    assert.deepEqual(r.changes, []); assert.match(r.note.first, /before you cancel/)
  }
})
test('our own cancel ran but its refund hasn’t shown up: no second refund, even when allowed', async () => {
  let cancelled = false, refunds = 0
  const shopify = async (query) => {
    if (query.includes('RefundOrder')) refunds++
    if (query.includes('CancelOrder')) { cancelled = true; return { data: { orderCancel: { jobResult: { id: 'j' }, orderCancelUserErrors: [] } } } }
    if (query.includes('CancelResult')) return { data: { node: { done: true, status: 'SUCCEEDED', errors: [] } } }
    return { data: { order: { cancelledAt: cancelled ? 'now' : null, cancellation: cancelled ? { staffNote: null } : null, capturable: false, currencyCode: 'USD', presentmentCurrencyCode: 'USD', totalReceivedSet: usd(180), totalRefundedSet: usd(0), transactions: [{ id: 't', kind: 'SALE', status: 'SUCCESS', gateway: 'g', amountSet: usd(180) }] } } }
  }
  const r = await cancelSafely({ orderId: 'o', shopify, mayRefund: true, wait: async () => {} })
  assert.equal(refunds, 0); assert.equal(r.note.first, 'Check if the $180 refund went through. If not, refund once.')
})
test('a late refund that shows up while the step is watching is not repeated', async () => {
  const r = await go({ before: (s) => s.cancel({ refund: true, refundAppears: 3 }), mayRefund: true })
  assert.equal(r.done, true); assert.equal(r.sent('RefundOrder'), 0); assert.equal(r.truth.refunded, 180)
})
test('known gap: a refund that shows up after the step stops watching is only stopped by Shopify’s own limit', async () => {
  for (const [limit, money] of [[true, 'refunded'], [false, 'refundedTwice']]) {
    const r = await go({ store: { limit }, before: (s) => s.cancel({ refund: true, refundAppears: 30 }), mayRefund: true })
    r.store.settle()
    assert.equal(r.sent('RefundOrder'), 1); assert.equal(r.store.truth().money, money)
  }
})
test('Shopify says the same refund is already in progress: not resent, and the note says to check first', async () => {
  const r = await go({ store: { fault: 'key-in-use' }, before: cancelledUnpaid, mayRefund: true })
  assert.equal(r.sent('RefundOrder'), 1); assert.match(r.note.first, /^Check if the \$180 refund went through/); assert.match(r.note.said, /in progress/)
  const lands = await go({ store: { fault: 'key-in-use' }, before: cancelledUnpaid, mayRefund: true, client: (s) => ({ after: (c) => { if (c.name === 'RefundOrder') s.refundByHand(180) } }) })
  assert.equal(lands.done, true); assert.equal(lands.truth.refunded, 180)
})
test('the page’s light engine gives the same result as the real GraphQL one in every case', async () => {
  const names = { OrderMoney: 'READ_ORDER', CancelOrder: 'CANCEL_ORDER', CancelResult: 'CANCEL_RESULT', RefundOrder: 'REFUND_ORDER' }
  assert.equal(cases.length, 40)
  for (const c of cases) for (const m of METHODS) {
    const [a, b] = await Promise.all([graphqlEngine, pageEngine].map((engine) => runCase(engine, m, c)))
    for (const k of ['truth', 'note', 'trail', 'calls']) assert.deepEqual(b[k], a[k])
    assert.ok(a.calls.every((call) => names[call.name] && !call.errors))
  }
})

test('two currencies: the note gives what the buyer paid, in their currency, and nothing is sent', async () => {
  const note = async (options, before = cancelledUnpaid) => { const r = await go({ store: options, before, mayRefund: true }); assert.equal(r.sent('RefundOrder'), 0); return r.note }
  assert.deepEqual(await note({ amount: 250, presentment: 'CAD' }), { facts: ['CA$250 charged.', 'CA$0 refunded.', 'The shop is in USD. The buyer pays in CAD.', 'The order says Cancelled.'], first: 'Refund the full CA$250 they paid, in CAD, once.', said: null })
  assert.deepEqual(await note({ amount: 85.5, presentment: 'EUR' }), { facts: ['€85.50 charged.', '€0 refunded.', 'The shop is in USD. The buyer pays in EUR.', 'The order says Cancelled.'], first: 'Refund the full €85.50 they paid, in EUR, once.', said: null })
  const partly = await note({ amount: 250, presentment: 'CAD' }, (s) => { s.refundByHand(60); s.cancel({ refund: false }) })
  assert.equal(partly.first, 'Check why only CA$60 went back before you send the rest.')
  // A full refund in the buyer's currency counts as full, whatever the exchange rate did since.
  const r = await go({ store: { amount: 250, presentment: 'CAD' }, before: (s) => s.cancel({ refund: true }) })
  assert.equal(r.done, true)
})
test('a rerun knows its own earlier cancel by the staff note and never sends a second refund', async () => {
  assert.ok(STAFF_NOTE.length <= 255) // Shopify's limit
  for (const [when, refundAppears] of [['between runs', 12], ['during run 2', 6], ['never', null]]) {
    const store = createStore(graphqlEngine, { refundAppears })
    const shopify = store.client()
    const run = () => cancelSafely({ orderId: store.orderId, shopify, mayRefund: true, wait: async () => store.tick() })
    const one = await run()
    assert.equal(one.done, false, when); assert.equal(one.note.first, 'Check if the $180 refund went through. If not, refund once.')
    if (when === 'between runs') store.settle()
    const two = await run()
    store.settle()
    assert.equal(shopify.calls.filter((c) => c.name === 'RefundOrder').length, 0, when)
    assert.equal(two.done, refundAppears !== null, when); assert.equal(store.truth().refunded, refundAppears === null ? 0 : 180)
    if (!two.done) assert.equal(two.note.first, one.note.first)
  }
  // An order that is cancelled but won't say by whom is treated the same way.
  const unsigned = await look([['SALE', 'SUCCESS']], { received: 180, cancellation: null })
  assert.deepEqual(unsigned.changes, []); assert.match(unsigned.note.first, /^Check if/)
})
test('the cancel job reports an error but the order is cancelled anyway: the refund counts as asked for', async () => {
  for (const [refundAppears, noteAppears] of [[12, 4], [12, null], [null, 4]]) {
    const r = await go({ store: { fault: 'job-cancels-but-errors', refundAppears, noteAppears }, mayRefund: true })
    assert.equal(r.sent('RefundOrder'), 0); assert.equal(r.done, false); assert.match(r.note.first, /^Check if the \$180 refund went through/)
    r.store.settle()
    assert.equal(r.store.truth().refunded, refundAppears === null ? 0 : 180)
  }
})
test('two holds, one released: the note gives only the hold that is left', async () => {
  const r = await look([['AUTHORIZATION', 'SUCCESS', 180], ['AUTHORIZATION', 'SUCCESS', 200], ['VOID', 'SUCCESS', 180, 0]])
  assert.equal(r.done, false); assert.deepEqual(r.note.facts, ['Nothing charged.', '$200 may still be on hold.', 'The order says Cancelled.']); assert.equal(r.note.first, 'Check the $200 hold is gone before you tell the customer.')
  const both = await look([['AUTHORIZATION', 'SUCCESS', 180], ['AUTHORIZATION', 'SUCCESS', 200], ['VOID', 'SUCCESS', 180, 0], ['VOID', 'SUCCESS', 0, 1]])
  assert.equal(both.done, true)
})
test('gift card refunded, card hold not released: not done, and the note gives the hold', async () => {
  const mixed = [['SALE', 'SUCCESS', 50], ['AUTHORIZATION', 'SUCCESS', 130], ['REFUND', 'SUCCESS', 50, 0]]
  const r = await look(mixed, { received: 50, refunded: 50 })
  assert.equal(r.done, false); assert.deepEqual(r.note.facts, ['$50 charged.', '$50 refunded.', '$130 may still be on hold.', 'The order says Cancelled.']); assert.equal(r.note.first, 'Check the $130 hold is gone before you tell the customer.')
  const owed = await look(mixed.slice(0, 2), { received: 50 })
  assert.deepEqual(owed.changes, []); assert.equal(owed.note.first, 'Refund $50 once. Then check the $130 hold is gone.')
  const released = await look([...mixed, ['VOID', 'SUCCESS', 130, 1]], { received: 50, refunded: 50 })
  assert.equal(released.done, true)
  // Still open: one cancel refunds the card and releases the hold.
  const open = await go({ store: { payments: [{ amount: 50 }, { hold: true, amount: 130 }] } })
  assert.equal(open.done, true); assert.equal(open.truth.money, 'refunded'); assert.equal(open.truth.onHold, 0)
})
test('5,000 random orders: no wrong amount, no false "done", and the only double refund is the one the README names', async () => {
  const c = await random({ orders: 5000, seed: 7 })
  assert.deepEqual(c.examples, []); assert.deepEqual(c.unexplained, [])
  assert.equal(c.wrongAmounts, 0); assert.equal(c.falseDone, 0); assert.equal(c.doubleRefunds, c.lateRefundBySomeoneElse); assert.ok(c.refunds > 1000)
})
test('all 40 drawers in all three modes: headline, bubble, till, reason, switch text and drawer colour agree', async () => {
  const results = JSON.parse(readFileSync(new URL('../evidence/results.json', import.meta.url), 'utf8'))
  let seen = 0
  for (const mode of ['readsError', 'asksFirst', 'mayRefund']) for (const row of results.rows) {
    const { payment, cancelInShopify, refundSwitch, first, loseReply, sentTwice } = row
    const state = { payment, cancelInShopify, refundSwitch: refundSwitch ?? false, first, loseReply, sentTwice, amount: 180, currency: 'USD', method: mode }
    const mine = await runCase(pageEngine, mode === 'mayRefund' ? 'mayRefund' : 'asksFirst', state)
    const v = view(state, { mine, plain: await runCase(pageEngine, 'readsError', state) })
    // Worked out from the setup and the calls, not from what the view read.
    const sent = mine.calls.some((c) => c.name === 'RefundOrder')
    const byShipHero = cancelInShopify && first === 'shiphero'
    const money = payment === 'hold' ? 'released' : byShipHero && !refundSwitch && !sent ? 'owed' : 'refunded'
    const where = `${mode} ${JSON.stringify(row)}`
    assert.equal(v.headline, { owed: 'Maya is still owed $180.', refunded: 'Maya has her $180 back.', released: 'Maya was never charged.' }[money], where)
    assert.deepEqual([v.bubble(false), v.bubble(true)], { owed: ['Where’s my $180?', 'Still waiting.'], refunded: ['Got it, thanks!', 'Got it, thanks!'], released: ['Never charged. Phew.', 'Never charged. Phew.'] }[money], where)
    assert.equal(v.till, { owed: 'Maya’s $180', refunded: 'Refunded', released: 'Hold released' }[money], where)
    assert.match(v.reason.lead + v.reason.text, money === 'owed' ? /she’s owed/ : sent ? /^It refunded once/
      : payment === 'hold' ? (byShipHero && refundSwitch ? /authorization is voided/ : /hold will be automatically released/)
        : byShipHero ? /a refund is issued instead/ : mode === 'readsError' ? /^Cancel Shopify order cancelled it and refunded her/ : /^It cancelled the order/, where)
    // Nobody gets credit for what someone else did.
    assert.equal(v.reason.tag, money === 'owed' ? 'My reading' : sent ? 'My step' : byShipHero ? (payment === 'hold' && !refundSwitch ? 'Shopify says' : 'ShipHero says')
      : payment === 'hold' ? 'Shopify says' : mode === 'readsError' ? 'Two-step action' : 'My step', where)
    assert.match(v.mayNow, money === 'owed' ? /^Off: a person/ : sent ? /^On: it sent one/ : payment === 'hold' ? /never charged/ : byShipHero ? /ShipHero refunded her/ : /the cancel refunded her/, where)
    assert.equal(v.first, money === 'owed' ? 'Refund $180 once.' : null, where)
    assert.equal(row[mode], money, where)
    assert.equal(v.runs.length, sentTwice ? 2 : 1); assert.ok(v.runs.every((lines) => lines.length))
    seen++
  }
  assert.equal(seen, 120)
})
