// Runs all 64 cases through each method and compares them with the outcomes written down beforehand.
import { readFileSync, writeFileSync } from 'node:fs'
import { cash } from '../step/note.js'
import { METHODS, cases, runCase } from '../stand-in/run-case.js'

const file = (p) => new URL(p, import.meta.url)
const sdl = readFileSync(file('../schema/shopify-2026-10.graphql'), 'utf8')
const expected = JSON.parse(readFileSync(file('expected.json')))
const moneyOf = new Map(expected.setups.map(([payment, c, r, first, two, asks, may]) => [[payment, c, r, first].join(), { statusOnly: two, readsError: two, asksFirst: asks, mayRefund: may }]))

const totals = Object.fromEntries(METHODS.map((m) => [m, { owed: 0, owedUnsaid: 0, refundedTwice: 0, notes: 0 }]))
const rows = []
const problems = []
for (const c of cases) {
  const row = { ...c }
  for (const m of METHODS) {
    const { truth, note } = await runCase(sdl, m, c)
    const t = totals[m]
    const said = note?.facts?.join(' ') ?? ''
    const saysMoney = said.includes(`${cash(truth.received * 1000)} charged.`) && said.includes(`${cash(truth.refunded * 1000)} refunded.`)
    if (truth.money === 'owed') { t.owed++; if (!saysMoney) t.owedUnsaid++ }
    if (truth.money === 'refundedTwice') t.refundedTwice++
    if (note) t.notes++
    if (note?.facts && !saysMoney) problems.push(`${m}: note disagrees with the store in ${JSON.stringify(c)}`)
    const want = moneyOf.get([c.payment, c.cancelInShopify, c.refundSwitch, c.first].join())[m]
    if (truth.money !== want) problems.push(`${m}: expected ${want}, got ${truth.money} in ${JSON.stringify(c)}`)
    row[m] = { money: truth.money, note: Boolean(note), saysMoney }
  }
  rows.push(row)
}
for (const m of METHODS) for (const k of Object.keys(totals[m])) if (totals[m][k] !== expected.totals[m][k]) problems.push(`${m}.${k}: expected ${expected.totals[m][k]}, got ${totals[m][k]}`)

writeFileSync(file('results.json'), JSON.stringify({ cases: cases.length, totals, rows }, null, 1) + '\n')
console.table(totals)
console.log(problems.length ? `${problems.length} differ from what was expected:\n${problems.join('\n')}` : `All ${cases.length} cases match what was written down before the run.`)
if (problems.length) process.exitCode = 1
