import test from 'node:test'
import assert from 'node:assert/strict'
import { settle, parseTotal, money, SOURCES } from '../public/model.js'

const base = { cancelInShopify: true, refund: true, captured: true, first: 'shiphero' }
const run = (o) => settle({ ...base, ...o })

test('both switches on, card charged: refunded, quoted', () =>
  assert.deepEqual(run({}), { refused: true, money: 'refunded', basis: 'quoted', source: 'refund' }))
test('both switches on, only authorized: hold released, quoted', () =>
  assert.deepEqual(run({ captured: false }), { refused: true, money: 'released', basis: 'quoted', source: 'void' }))
test('refund switch off, card charged: still owed, marked as inferred', () =>
  assert.deepEqual(run({ refund: false }), { refused: true, money: 'owed', basis: 'inferred', source: 'attempt' }))
test('step two first: nothing refused, refund goes out whatever the refund switch says', () => {
  for (const refund of [true, false]) {
    const r = run({ first: 'step2', refund })
    assert.equal(r.refused, false); assert.equal(r.money, 'refunded')
  }
})
test('Shopify cancel off: refund switch is ignored and step two does the work', () =>
  assert.deepEqual(run({ cancelInShopify: false, refund: false }), run({ cancelInShopify: false, refund: true })))
test('every one of the 16 cases names a real source; only a refused step can leave money owed', () => {
  for (const c of [true, false]) for (const r of [true, false]) for (const p of [true, false]) for (const f of ['shiphero', 'step2']) {
    const out = settle({ cancelInShopify: c, refund: r, captured: p, first: f })
    assert.ok(SOURCES[out.source]); if (out.money === 'owed') assert.ok(out.refused && !r && p)
  }
})
test('order total accepts plain amounts only', () => {
  assert.equal(parseTotal('180'), 180); assert.equal(parseTotal(' 64.50 '), 64.5)
  for (const bad of ['', '0', '-5', '1e3', '12.345', 'abc', '100000', '$40']) assert.equal(parseTotal(bad), null)
  assert.equal(money(180), '$180'); assert.equal(money(1064.5), '$1,064.50')
})
