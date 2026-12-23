import results from '../evidence/results.json'
import { cash, facts } from '../step/note.js'
import { pageEngine } from '../stand-in/page-engine.js'
import { runCase } from '../stand-in/run-case.js'

const $ = (id) => document.getElementById(id)
const scene = $('scene')
const still = matchMedia('(prefers-reduced-motion: reduce)')
const START = { payment: 'charged', cancelInShopify: true, refundSwitch: false, first: 'shiphero', loseReply: false, sentTwice: false }
const state = { ...START, amount: 180, mayRefund: false }

const SHIPHERO = 'https://developer.shiphero.com/schema/types/cancel-order-input.html'
const SHOPIFY = 'https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel'
const QUOTES = {
  refund: ['ShipHero says', 'if the payment was already captured, a refund is issued instead', SHIPHERO],
  void: ['ShipHero says', 'if the payment was authorized but not yet captured, the authorization is voided', SHIPHERO],
  release: ['Shopify says', 'that hold will be automatically released when the order is cancelled', SHOPIFY],
  owed: ['My reading', 'Whether to attempt to reverse the order\'s payment', SHIPHERO],
}

/** A plain dollar amount from 0.01 to 99,999.99, or null. */
function parseTotal(text) {
  const t = text.trim().replace(/^\$\s*/, '').replace(/^(\d{1,2}),(\d{3})/, '$1$2')
  return /^(\d{1,5}(\.\d{0,2})?|\.\d{1,2})$/.test(t) && Number(t) > 0 ? Number(t) : null
}

function reason(mine) {
  const sent = mine.trail.find((t) => t.did === 'refund')
  const cancelled = mine.trail.some((t) => t.did === 'cancel')
  if (sent) return ['My step', 'It refunded once, then read the order again to be sure.']
  if (cancelled) return state.payment === 'charged' ? ['My step', 'It cancelled the order, asked for the refund and checked it arrived.'] : QUOTES.release
  if (state.payment === 'hold') return state.refundSwitch ? QUOTES.void : QUOTES.release
  return state.refundSwitch ? QUOTES.refund : QUOTES.owed
}

const TRAIL = { read: (t) => `Read the order: ${t.cancelled ? 'cancelled' : 'still open'}, ${{ owed: 'money still owed', refunded: 'refunded', released: 'never charged', held: 'money on hold', refunding: 'refund on its way', partial: 'partly refunded' }[t.money]}`, cancel: (t) => `Asked Shopify to cancel: ${t.said}`, ask: () => 'Asked if the cancel had finished', refund: (t) => `Sent one refund: ${t.said}` }

const shipheroFirst = () => state.cancelInShopify && state.first === 'shiphero'
/** Cancelled with nothing back: the only time the money switch matters. */
const missing = (mine) => mine.truth.money === 'owed' || mine.trail.some((t) => t.did === 'refund')

/** The two documented steps as rows: what ran, what came back, and why. */
function steps(plain) {
  return [['Cancel in ShipHero', 'Done'], ...plain.tries.map(({ reply }, i) => [
    i ? 'Second try' : 'Cancel Shopify order',
    { done: 'Done', refused: 'Refused', lost: 'No reply' }[reply],
    reply === 'lost' ? 'The reply got lost' : reply === 'refused' ? (shipheroFirst() ? 'ShipHero already cancelled it' : 'The first try already cancelled it') : '',
  ])]
}

let turn = 0
async function runDesk() {
  const mine = await runCase(pageEngine, state.mayRefund ? 'mayRefund' : 'asksFirst', state)
  const plain = await runCase(pageEngine, 'readsError', state)
  return { mine, plain }
}

function paint({ mine, plain }) {
  const amount = cash(state.amount * 1000)
  const money = mine.truth.money
  document.querySelectorAll('[data-total]').forEach((el) => { el.textContent = amount })
  scene.dataset.money = money

  $('log').replaceChildren(...steps(plain).map(([text, said, why]) => {
    const li = document.createElement('li')
    li.className = said === 'Done' ? 'good' : 'bad'
    li.append(document.createElement('i'), Object.assign(document.createElement('span'), { textContent: text }), Object.assign(document.createElement('em'), { textContent: said }))
    if (why) li.append(Object.assign(document.createElement('small'), { textContent: why }))
    return li
  }))
  const noted = Boolean(plain.note)
  $('doc-text').textContent = !noted ? 'Both steps finished, so no note.'
    : 'It says AI Agent “failed to perform one or more Action steps” and links to the event log.' + (plain.reply === 'refused' ? ' Its docs don’t say if Shopify’s refusal counts as failed.' : '')
  $('maybe').hidden = plain.reply !== 'refused'
  $('doc-link').textContent = noted ? 'Gorgias’s custom Actions page' : 'Gorgias’s event logs page'
  $('doc-link').href = noted
    ? 'https://docs.gorgias.com/en-US/create-actions-use-advanced-options-to-build-custom-actions-for-ai-agent-1060364'
    : 'https://docs.gorgias.com/en-US/view-event-logs-for-ai-agent-actions-1059784'

  const lines = mine.note?.facts ?? facts(mine.order)
  $('facts').replaceChildren(...lines.map((text) => Object.assign(document.createElement('li'), { textContent: text })))
  $('t-mine').textContent = mine.done ? 'No note needed. My step read:' : 'The note my step writes'
  $('first').textContent = mine.note?.first ?? ''
  $('first').hidden = mine.done
  $('sheet').classList.toggle('done', mine.done)
  $('mini').textContent = mine.done ? `No note needed. ${lines.slice(0, 2).join(' ')}` : `${lines.slice(0, 2).join(' ')} ${mine.note.first}`

  $('v-line').textContent = { owed: `Maya is still owed ${amount}.`, refunded: `Maya has her ${amount} back.`, released: 'Maya was never charged.' }[money]
  $('slip').textContent = money === 'refunded' ? 'Refunded' : 'Hold released'
  const [tag, text, url] = reason(mine)
  $('v-tag').textContent = tag
  const quote = url && Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener', textContent: `“${text}”` })
  $('v-src').replaceChildren(...(tag === 'My reading' ? ['With ShipHero’s refund off, she’s owed. No page says it outright. ', quote] : [quote ?? text]))

  $('trail').replaceChildren(...mine.trail.map((t) => TRAIL[t.did](t)).filter((t, i, all) => t !== all[i - 1]).map((t) => Object.assign(document.createElement('li'), { textContent: t })))

  $('s-refund').setAttribute('aria-checked', state.refundSwitch)
  $('s-cancel').setAttribute('aria-checked', state.cancelInShopify)
  $('s-may').setAttribute('aria-checked', state.mayRefund)
  $('may-now').textContent = missing(mine) ? (state.mayRefund ? 'On: it sends one' : 'Off: a person sends it')
    : money === 'released' ? 'Not needed: never charged' : mine.trail.some((t) => t.did === 'cancel') ? 'Not needed: its cancel refunds her' : 'Not needed: she has it'
  $('s-refund').disabled = $('order-first').disabled = !state.cancelInShopify
  const hold = state.payment === 'hold'
  $('pay-now').textContent = hold ? 'On hold' : 'Charged'
  $('pay-flip').textContent = hold ? 'Tap: charge it' : 'Tap: only hold it'
  $('pay').setAttribute('aria-pressed', hold)
  $('first-now').textContent = shipheroFirst() ? 'ShipHero' : 'The next step'
  $('first-flip').textContent = state.cancelInShopify ? 'The docs don’t say. Tap to swap' : 'ShipHero leaves Shopify alone'
  $('order-first').setAttribute('aria-pressed', !shipheroFirst())
  speak()
}

function speak() {
  const open = scene.dataset.open === 'true'
  $('bubble').textContent = { owed: open ? 'Still waiting.' : `Where’s my ${cash(state.amount * 1000)}?`, refunded: 'Got it, thanks!', released: 'Never charged. Phew.' }[scene.dataset.money]
  $('key').textContent = open ? 'Close the till' : 'Open the till'
  $('key').setAttribute('aria-expanded', open)
}

// The refund leaves the drawer and lands with Maya.
function fly() {
  if (still.matches || scene.dataset.money !== 'refunded' || scene.dataset.open !== 'true') return
  const from = $('drawer').getBoundingClientRect(), to = $('maya').querySelector('svg').getBoundingClientRect()
  const bill = Object.assign(document.createElement('div'), { className: 'fly', ariaHidden: 'true', textContent: cash(state.amount * 1000) })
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
$('s-may').addEventListener('click', () => change({ mayRefund: !state.mayRefund }))
$('pay').addEventListener('click', () => change({ payment: state.payment === 'hold' ? 'charged' : 'hold' }))
$('order-first').addEventListener('click', () => change({ first: state.first === 'step' ? 'shiphero' : 'step' }))
$('total').addEventListener('input', (e) => {
  const amount = parseTotal(e.target.value)
  $('total-err').textContent = amount ? '' : `Try an amount like 64.50. Still using ${cash(state.amount * 1000)}.`
  e.target.setAttribute('aria-invalid', !amount)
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
    change({ payment, cancelInShopify, refundSwitch: refundSwitch ?? false, first, loseReply, sentTwice, mayRefund: method === 'mayRefund' }, { keepCase: true })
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
let method = 'readsError'
function shelve() {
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
document.querySelectorAll('[data-method]').forEach((b) => b.addEventListener('click', () => { method = b.dataset.method; shelve() }))

shelve()
change({})

// On a phone the sheet scrolls away from the switches, so a short copy of it stays at the bottom.
const inView = new Map()
const watch = new IntersectionObserver((seen) => {
  seen.forEach((e) => inView.set(e.target, e.isIntersecting))
  $('mini').classList.toggle('up', !inView.get($('sheet')) && inView.get(document.querySelector('.desk')))
})
watch.observe($('sheet'))
watch.observe(document.querySelector('.desk'))
