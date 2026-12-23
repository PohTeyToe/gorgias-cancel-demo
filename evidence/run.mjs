// Runs all 40 cases through each method and compares them with expected.json.
import { readFileSync, writeFileSync } from 'node:fs'
import { cash } from '../step/note.js'
import { graphqlEngine } from '../stand-in/graphql-engine.js'
import { METHODS, cases, runCase } from '../stand-in/run-case.js'

const file = (p) => new URL(p, import.meta.url)
const expected = JSON.parse(readFileSync(file('expected.json')))
const name = (c) => [c.payment, c.cancelInShopify, c.refundSwitch, c.first].join()
const moneyOf = new Map(expected.setups.map(([payment, cancelInShopify, refundSwitch, first, two, asks, may]) =>
  [name({ payment, cancelInShopify, refundSwitch, first }), { statusOnly: two, readsError: two, asksFirst: asks, mayRefund: may }]))

const totals = Object.fromEntries(METHODS.map((m) => [m, { owed: 0, refundedTwice: 0, notes: 0 }]))
const rows = []
const problems = []
if (cases.length !== expected.totals.cases) problems.push(`expected ${expected.totals.cases} cases, got ${cases.length}`)
for (const c of cases) {
  const row = { ...c }
  for (const m of METHODS) {
    const { truth, note } = await runCase(graphqlEngine, m, c)
    const t = totals[m]
    if (truth.money === 'owed') t.owed++
    if (truth.money === 'refundedTwice') t.refundedTwice++
    if (note) t.notes++
    if (note?.facts) {
      const said = note.facts.join(' ')
      if (!said.includes(`${cash(truth.received * 1000)} charged.`) || !said.includes(`${cash(truth.refunded * 1000)} refunded.`)) problems.push(`${m}: note disagrees with the store in ${JSON.stringify(c)}`)
    } else if (m === 'asksFirst' && truth.money === 'owed') problems.push(`${m}: owed without a note in ${JSON.stringify(c)}`)
    const want = moneyOf.get(name(c))[m]
    if (truth.money !== want) problems.push(`${m}: expected ${want}, got ${truth.money} in ${JSON.stringify(c)}`)
    row[m] = truth.money
  }
  rows.push(row)
}
for (const m of METHODS) for (const k of Object.keys(totals[m])) if (totals[m][k] !== expected.totals[m][k]) problems.push(`${m}.${k}: expected ${expected.totals[m][k]}, got ${totals[m][k]}`)

writeFileSync(file('results.json'), JSON.stringify({ cases: cases.length, totals, rows }, null, 1) + '\n')
console.table(totals)
console.log(problems.length ? `${problems.length} differ from what was expected:\n${problems.join('\n')}` : `All ${cases.length} cases match expected.json.`)
if (problems.length) process.exitCode = 1
