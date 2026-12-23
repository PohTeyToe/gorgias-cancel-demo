// Random orders with everything going wrong at once: lost replies, reruns, late refunds, odd payment records,
// other people refunding, and no limit in the stand-in on refunding more than was paid.
// The checks below read the stand-in's own records, not what the step says about them.
import { writeFileSync } from 'node:fs'
import { cancelSafely } from '../step/cancel-safely.js'
import { cash } from '../step/note.js'
import { pageEngine } from '../stand-in/page-engine.js'
import { createStore } from '../stand-in/store.js'

const cents = (n) => Math.round(n * 100) / 100

/** mulberry32: small and repeatable. */
function dice(seed) {
  const next = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { chance: (p) => next() < p, pick: (list) => list[Math.floor(next() * list.length)], whole: (a, b) => a + Math.floor(next() * (b - a + 1)) }
}

async function oneOrder(d, count) {
  const buyer = d.chance(0.2) ? d.pick(['CAD', 'EUR', 'JPY']) : 'USD'
  const money = () => (buyer === 'JPY' ? d.whole(100, 50000) : d.whole(50, 50000) / 100)
  const payments = Array.from({ length: d.pick([1, 1, 1, 1, 2, 3]) }, () => ({ hold: d.chance(0.3), amount: money() }))
  const store = createStore(pageEngine, {
    payments, presentment: buyer, jobDelay: d.whole(0, 9), refundAppears: d.pick([0, 0, 0, 3, 12, 40, null]), releaseAfter: d.pick([0, 0, 0, 5, 40, null]), noteAppears: d.pick([0, 0, 0, 2, 4]),
    fault: d.pick([null, null, null, null, null, null, 'no-refund-permission', 'job-fails', 'job-cancels-but-errors', 'job-cancels-but-errors', 'job-never-ends', 'refund-refused', 'refund-stays-pending', 'refund-fails-later', 'refund-shows-late', 'key-in-use']),
  })
  const others = () => store.records().filter((t) => t.by !== 'step')

  // Records already on the order.
  for (const hold of store.records().filter((t) => t.kind === 'AUTHORIZATION')) if (d.chance(0.25)) { hold.holding = false; store.add('CAPTURE', d.chance(0.8) ? hold.value : cents(hold.value / 2), { parent: hold }) }
  if (d.chance(0.12)) store.add(d.pick(['SALE', 'CAPTURE', 'REFUND', 'VOID', 'AUTHORIZATION', 'CHANGE', 'SUGGESTED_REFUND']), money(), { status: d.pick(['FAILURE', 'PENDING', 'ERROR', 'UNKNOWN', 'AWAITING_RESPONSE']) })
  const slow = store.records().filter((t) => t.status !== 'SUCCESS' && t.status !== 'FAILURE')
  slow.forEach((t) => store.later(d.pick([2, 15, 50, null]), () => { t.status = d.pick(['SUCCESS', 'FAILURE']); if (t.kind === 'AUTHORIZATION' && t.status === 'SUCCESS') t.holding = true }))

  // Someone at the shop refunds all or part, or the refund is asked for now and shows later.
  if (d.chance(0.2)) {
    const all = store.truth().received, value = d.chance(0.6) ? all : cents(all / 3)
    if (value > 0) store.later(d.pick([0, 0, 4, 20, 60]), () => {
      const t = store.add('REFUND', value, { status: d.pick(['SUCCESS', 'SUCCESS', 'PENDING']) })
      if (t.status === 'PENDING') store.later(d.pick([2, 20, null]), () => { t.status = d.pick(['SUCCESS', 'SUCCESS', 'FAILURE']) })
    })
  }
  // ShipHero's cancel lands before, during or after, or never.
  const lands = d.pick(['before', 'before', 'before', 'during', 'after', 'never'])
  const shiphero = () => store.cancel({ refund: d.chance(0.5), refundDelay: d.pick([0, 0, 3, 30]), refundAppears: d.pick([0, 0, 3, 30]), releaseAfter: d.pick([0, 0, 5, null]) })
  if (lands === 'before') shiphero()
  if (lands === 'during') store.later(d.whole(1, 14), shiphero)

  const bad = d.pick([0, 0, 0.05, 0.2, 0.5])
  let seen = null // the last order the step got an answer about
  let gone = false
  const shopify = store.client({
    drop: () => d.chance(bad / 2),
    lose: () => (gone = d.chance(bad)),
    after: (call, body) => { if (call.name === 'OrderMoney') seen = body.data.order },
  })
  const client = async (query, variables) => { const before = seen; try { const body = await shopify(query, variables); return body } catch (e) { if (gone) seen = before; gone = false; throw e } }

  for (let run = d.pick([1, 1, 2, 3]); run > 0; run--) {
    seen = null
    const from = shopify.calls.length
    const result = await cancelSafely({ orderId: store.orderId, shopify: client, mayRefund: d.chance(0.7), wait: async () => store.tick() })
    count.runs++
    if (!result.done) count.notes++
    check(result, seen, shopify.calls.slice(from), store, buyer, count)
    for (let gap = d.pick([0, 1, 10, 60]); gap > 0; gap--) store.tick()
  }
  if (lands === 'after') shiphero()
  store.settle()

  // More money went back than came in, and this step sent some of it.
  const back = store.records().filter((t) => t.kind === 'REFUND' && t.status === 'SUCCESS')
  const mine = back.filter((t) => t.by === 'step')
  count.refunds += mine.length
  if (!mine.length || store.truth().refunded <= store.truth().received) return
  count.doubleRefunds++
  // `at` is when a record appeared, `seen` is the step's last look before it asked.
  if (mine.length === 1 && others().some((t) => t.kind === 'REFUND' && t.status === 'SUCCESS' && t.at > mine[0].seen)) count.lateRefundBySomeoneElse++
  else count.unexplained.push(store.records().map((t) => [t.kind, t.status, t.value, t.by, t.at, t.seen].join(' ')))
}

function check(result, order, calls, store, buyer, count) {
  const wrong = (what) => { count.wrongAmounts++; if (count.examples.length < 5) count.examples.push({ what, note: result.note, order }) }
  const $ = (n) => cash(Math.round(n * 1000), buyer)
  const truth = store.truth()

  // A refund must be for exactly one payment, in full, on a one-currency order.
  for (const call of calls.filter((c) => c.name === 'RefundOrder')) {
    const [t] = call.variables.input.transactions
    if (t.amount !== truth.received.toFixed(2) || buyer !== 'USD') wrong('refund sent')
  }
  // Every amount in the note must match the order the step last saw.
  if (result.note && result.order) {
    const good = (kinds) => order.transactions.filter((t) => kinds.includes(t.kind) && t.status === 'SUCCESS')
    const sum = (list) => cents(list.reduce((n, t) => n + Number(t.amountSet.presentmentMoney.amount), 0))
    const received = sum(good(['SALE', 'CAPTURE'])), refunded = sum(good(['REFUND']))
    const closed = new Set(good(['CAPTURE', 'VOID']).map((t) => t.parentTransaction?.id))
    const held = sum(good(['AUTHORIZATION']).filter((t) => !closed.has(t.id)))
    const { facts, first } = result.note, text = facts.join(' ')
    if (received ? !text.includes(`${$(received)} charged.`) || !text.includes(`${$(refunded)} refunded.`) : !/^Nothing charged/.test(text)) wrong('charged or refunded')
    if (held ? !text.includes(`${$(held)} `) : /on hold/.test(text)) wrong('hold')
    const says = /(?:^Refund(?: the full)?|^Check if the) (\S+)/.exec(first)
    if (says && (says[1] !== $(received) || refunded)) wrong('what to refund')
    if (says && buyer !== 'USD' && !first.includes(`in ${buyer}`)) wrong('currency')
  }
  if (result.done && !(truth.cancelled && truth.refunded === truth.received && truth.onHold === 0)) {
    count.falseDone++
    if (count.examples.length < 5) count.examples.push({ what: 'false done', truth, trail: result.trail, records: store.records().map((t) => [t.kind, t.status, t.value, t.by, t.at, t.seen, t.parent?.id.slice(-2)].join(' ')) })
  }
}

export async function random({ orders, seed = 20261223 }) {
  const count = { orders: 0, runs: 0, notes: 0, refunds: 0, doubleRefunds: 0, lateRefundBySomeoneElse: 0, wrongAmounts: 0, falseDone: 0, unexplained: [], examples: [] }
  const d = dice(seed)
  for (; count.orders < orders; count.orders++) await oneOrder(d, count)
  return count
}

if (process.argv[1]?.endsWith('random.mjs')) {
  const seed = Number(process.argv[2]) || 20261223
  const start = Date.now()
  const { unexplained, examples, ...count } = await random({ orders: 100000, seed })
  console.log(`Seed ${seed}, ${Math.round((Date.now() - start) / 1000)} seconds`)
  console.table(count)
  if (unexplained.length || examples.length) { console.log(JSON.stringify({ unexplained: unexplained.slice(0, 5), examples }, null, 1)); process.exitCode = 1 }
  else if (seed === 20261223) writeFileSync(new URL('random.json', import.meta.url), JSON.stringify({ seed, ...count }, null, 1) + '\n')
}
