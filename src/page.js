import results from '../evidence/results.json'
import { cash } from '../step/note.js'
import { pageEngine } from '../stand-in/page-engine.js'
import { runCase } from '../stand-in/run-case.js'
import { shipheroFirst, view } from './view.js'

const $ = (id) => document.getElementById(id)
const scene = $('scene')
const still = matchMedia('(prefers-reduced-motion: reduce)')
const START = { payment: 'charged', cancelInShopify: true, refundSwitch: false, first: 'shiphero', loseReply: false, sentTwice: false }
const state = { ...START, amount: 180, currency: 'USD', method: 'readsError' }

/** A plain amount from 0.01 to 99,999.99, or null. */
function parseTotal(text) {
  const t = text.trim().replace(/^\$\s*/, '').replace(/^(\d{1,2}),(\d{3})/, '$1$2')
  return /^(\d{1,5}(\.\d{0,2})?|\.\d{1,2})$/.test(t) && Number(t) > 0 ? Number(t) : null
}

let turn = 0
async function runDesk() {
  const mine = await runCase(pageEngine, state.method === 'mayRefund' ? 'mayRefund' : 'asksFirst', state)
  const plain = await runCase(pageEngine, 'readsError', state)
  return { mine, plain }
}

const el = (tag, textContent, more) => Object.assign(document.createElement(tag), { textContent }, more)
let now // what the desk shows
function paint(result) {
  now = view(state, result)
  document.querySelectorAll('[data-total]').forEach((e) => { e.textContent = now.amount })
  scene.dataset.money = now.money

  $('log').replaceChildren(...now.steps.map(([text, said, why]) => {
    const li = el('li', '', { className: said === 'Done' ? 'good' : 'bad' })
    li.append(el('i', ''), el('span', text), el('em', said))
    if (why) li.append(el('small', why))
    return li
  }))
  $('doc-text').textContent = !now.noted ? 'Both steps finished, so no note.'
    : 'It says AI Agent “failed to perform one or more Action steps” and links to the event log.' + (now.refused ? ' Its docs don’t say if Shopify’s refusal counts as failed.' : '')
  $('maybe').hidden = !now.refused
  $('doc-link').textContent = now.noted ? 'Gorgias’s custom Actions page' : 'Gorgias’s event logs page'
  $('doc-link').href = now.noted
    ? 'https://docs.gorgias.com/en-US/create-actions-use-advanced-options-to-build-custom-actions-for-ai-agent-1060364'
    : 'https://docs.gorgias.com/en-US/view-event-logs-for-ai-agent-actions-1059784'

  $('facts').replaceChildren(...now.facts.map((text) => el('li', text)))
  $('t-mine').textContent = now.first ? 'The note my step writes' : 'No note needed. My step reads:'
  $('first').textContent = now.first ?? ''
  $('first').hidden = !now.first
  $('sheet').classList.toggle('done', !now.first)
  $('sheet').classList.toggle('long', now.facts.length > 3)
  $('mini').textContent = now.mini

  const { tag, text, url, lead } = now.reason
  $('v-line').textContent = now.headline
  $('v-tag').textContent = tag
  $('v-src').replaceChildren(lead, url ? el('a', `“${text}”`, { href: url, target: '_blank', rel: 'noopener' }) : text)
  if (now.money !== 'owed') $('slip').textContent = now.till

  $('trail').replaceChildren(...now.runs.flatMap((lines, i) => {
    const list = el('ol', '')
    list.append(...lines.map((line) => el('li', line)))
    return now.runs.length > 1 ? [el('b', i ? 'Second run' : 'First run'), list] : [list]
  }))

  $('s-refund').setAttribute('aria-checked', state.refundSwitch)
  $('s-cancel').setAttribute('aria-checked', state.cancelInShopify)
  $('s-may').setAttribute('aria-checked', state.method === 'mayRefund')
  $('may-risk').hidden = state.method !== 'mayRefund'
  $('may-now').textContent = now.mayNow
  $('s-refund').disabled = $('order-first').disabled = !state.cancelInShopify
  $('currency').value = state.currency
  const hold = state.payment === 'hold'
  $('pay-now').textContent = hold ? 'On hold' : 'Charged'
  $('pay-flip').textContent = hold ? 'Tap: charge it' : 'Tap: only hold it'
  $('pay').setAttribute('aria-pressed', hold)
  $('first-now').textContent = shipheroFirst(state) ? 'ShipHero' : 'The next step'
  $('first-flip').textContent = state.cancelInShopify ? 'The docs don’t say. Tap to swap' : 'ShipHero leaves Shopify alone'
  $('order-first').setAttribute('aria-pressed', !shipheroFirst(state))
  speak()
}

function speak() {
  const open = scene.dataset.open === 'true'
  $('bubble').textContent = now.bubble(open)
  $('key').textContent = open ? 'Shut the drawer' : 'Look in the drawer'
  $('key').setAttribute('aria-expanded', open)
}

// The refund leaves the drawer and lands with Maya.
function fly() {
  if (still.matches || scene.dataset.money !== 'refunded' || scene.dataset.open !== 'true') return
  const from = $('drawer').getBoundingClientRect(), to = $('maya').querySelector('svg').getBoundingClientRect()
  const bill = Object.assign(document.createElement('div'), { className: 'fly', ariaHidden: 'true', textContent: now.amount })
  document.body.append(bill)
  const x = from.left + from.width / 2 - 70 + scrollX, y = from.top + 45 + scrollY
  bill.style.left = `${x}px`; bill.style.top = `${y}px`
  scene.classList.add('flying')
  const dx = to.left + to.width / 2 - 70 + scrollX - x, dy = to.top + to.height * 0.7 - 26 + scrollY - y
  bill.animate([
    { transform: 'none' }, { transform: `translate(${dx * 0.4}px, ${dy * 0.75}px) rotate(-14deg)`, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px) scale(.42) rotate(-8deg)` },
  ], { duration: 850, easing: 'cubic-bezier(.4,0,.3,1)' }).finished.catch(() => {}).then(() => { bill.remove(); scene.classList.remove('flying') })
}

async function change(patch, { keepCase = false } = {}) {
  if (Object.keys(patch).length) scene.dataset.touched = true
  Object.assign(state, keepCase ? {} : { loseReply: false, sentTwice: false }, patch)
  shelve()
  const mine = ++turn
  const before = scene.dataset.money
  const next = await runDesk()
  if (mine !== turn) return
  const moves = next.mine.truth.money !== before
  if (scene.dataset.open === 'true' && moves && !still.matches) {
    $('drawer').classList.add('shut')
    await new Promise((r) => setTimeout(r, 340))
    if (mine !== turn) return
    paint(next)
    $('drawer').classList.remove('shut')
    setTimeout(fly, 420)
  } else { $('drawer').classList.remove('shut'); paint(next) }
}

$('key').addEventListener('click', () => {
  scene.dataset.open = scene.dataset.open !== 'true'
  scene.dataset.touched = true
  speak()
  if (scene.dataset.open === 'true') $('till').scrollIntoView({ block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' })
  setTimeout(fly, 420)
})
$('s-refund').addEventListener('click', () => change({ refundSwitch: !state.refundSwitch }))
$('s-cancel').addEventListener('click', () => change({ cancelInShopify: !state.cancelInShopify }))
$('s-may').addEventListener('click', () => change({ method: state.method === 'mayRefund' ? 'asksFirst' : 'mayRefund' }))
$('currency').addEventListener('change', async (e) => { await change({ currency: e.target.value }, { keepCase: true }); checkTotal() })
$('pay').addEventListener('click', () => change({ payment: state.payment === 'hold' ? 'charged' : 'hold' }))
$('order-first').addEventListener('click', () => change({ first: state.first === 'step' ? 'shiphero' : 'step' }))
const checkTotal = () => {
  const amount = parseTotal($('total').value)
  $('total-err').textContent = amount ? '' : `Try an amount like 64.50. Still using ${now.amount}.`
  $('total').setAttribute('aria-invalid', !amount)
  return amount
}
$('total').addEventListener('input', () => {
  const amount = checkTotal()
  if (amount) change({ amount }, { keepCase: true })
})

// The cabinet: one drawer per case, coloured by the recorded results.
const cabinet = $('cabinet')
const words = (c) => [c.payment === 'charged' ? 'Card charged' : 'Card on hold', c.cancelInShopify ? `ShipHero cancels in Shopify too, its refund ${c.refundSwitch ? 'on' : 'off'}` : 'ShipHero leaves Shopify alone',
  c.cancelInShopify && (c.first === 'shiphero' ? 'ShipHero first' : 'next step first'), c.loseReply && 'reply lost', c.sentTwice && 'sent twice'].filter(Boolean).join(', ')
const boxes = results.rows.map((row, i) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', tabIndex: i ? -1 : 0 })
  b.append(document.createElement('i'))
  b.addEventListener('click', () => {
    const { payment, cancelInShopify, refundSwitch, first, loseReply, sentTwice } = row
    change({ payment, cancelInShopify, refundSwitch: refundSwitch ?? false, first, loseReply, sentTwice, currency: 'USD' }, { keepCase: true })
    scene.dataset.open = 'true'
    scene.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth' })
    $('key').focus({ preventScroll: true })
  })
  cabinet.append(b)
  return b
})
cabinet.addEventListener('keydown', (e) => {
  const cols = getComputedStyle(cabinet).gridTemplateColumns.split(' ').length
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key]
  const at = boxes.indexOf(document.activeElement)
  if (!move || !boxes[at + move]) return
  e.preventDefault()
  boxes[at].tabIndex = -1
  boxes[at + move].tabIndex = 0
  boxes[at + move].focus()
})
function shelve() {
  const { method } = state
  results.rows.forEach((row, i) => {
    const look = row[method] !== 'owed' ? 'ok' : method === 'asksFirst' ? 'told' : 'silent'
    boxes[i].className = look
    boxes[i].setAttribute('aria-label', `${words(row)}. ${{ ok: 'Money settled', told: 'Maya still owed, and my step’s note gives the amount', silent: 'Maya still owed' }[look]}`)
    boxes[i].title = words(row)
  })
  const t = results.totals[method]
  $('score').replaceChildren(Object.assign(document.createElement('b'), { textContent: t.owed }), ` of ${results.cases} ` + {
    readsError: 'end cancelled with Maya still owed.',
    asksFirst: 'still owed. Each ends in a note with the amount.',
    mayRefund: 'still owed. My step sent the missing refund.',
  }[method])
  document.querySelectorAll('[data-method]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.method === method))
}
document.querySelectorAll('[data-method]').forEach((b) => b.addEventListener('click', () => change({ method: b.dataset.method }, { keepCase: true })))

change({})

// On a phone the sheet scrolls away from the switches, so a short copy of it stays at the bottom.
const inView = new Map()
const controls = [document.querySelector('.lead'), document.querySelector('.desk')]
const watch = new IntersectionObserver((seen) => {
  seen.forEach((e) => inView.set(e.target, e.isIntersecting))
  $('mini').classList.toggle('up', !inView.get($('sheet')) && controls.some((e) => inView.get(e)))
})
watch.observe($('sheet'))
controls.forEach((e) => watch.observe(e))
