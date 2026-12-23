import { settle, parseTotal, money, SOURCES } from './model.js'

const $ = (id) => document.getElementById(id)
const scene = $('scene')
const still = matchMedia('(prefers-reduced-motion: reduce)')
const state = { cancelInShopify: true, refund: false, captured: true, first: 'shiphero', total: 180, guess: null }

const NOTE = {
  failed: { text: '“it failed to perform one or more Action steps and handed over the ticket to your team”', link: 'How Gorgias’s docs describe the note', url: 'https://docs.gorgias.com/en-US/create-actions-use-advanced-options-to-build-custom-actions-for-ai-agent-1060364' },
  fine: { text: 'Both steps finished. Nothing to hand over.', link: 'How Gorgias logs each step', url: 'https://docs.gorgias.com/en-US/view-event-logs-for-ai-agent-actions-1059784' },
}

const words = (m, amount) => ({
  owed: { line: `Her ${amount} is still in the till.`, bubble: 'Nothing yet.', slip: '', stamp: 'Still owed',
    moved: `No. ${amount} was charged and $0 has gone back.`,
    check: `The order’s payments, not its “Cancelled” label. If Shopify shows $0 refunded, refund ${amount} once.` },
  refunded: { line: `Her ${amount} went back.`, bubble: 'Got it, thanks!', slip: 'Refunded', stamp: 'Refunded',
    moved: `Yes. ${amount} went back to her card.`,
    check: `That Shopify shows ${amount} refunded. If it does, don’t refund again.` },
  released: { line: 'She was never charged.', bubble: 'The hold is gone.', slip: 'Hold released', stamp: 'Never charged',
    moved: `No. ${amount} was only on hold, and the hold was released.`,
    check: 'That Shopify shows the payment as voided. If it does, there is nothing to refund.' },
}[m])

function more(out) {
  if (!out.refused) return out.money === 'refunded' ? 'Step two ran, and its refund covered her.' : 'Step two ran, and the hold was let go.'
  if (state.flipped) return 'Same “Cancelled” order, same note.'
  const right = (state.guess === 'owed') === (out.money === 'owed')
  return `${right ? 'Good call.' : 'Easy to miss.'} The order still says cancelled. Now flip the refund switch.`
}

function paint() {
  const out = settle(state)
  const amount = money(state.total)
  const w = words(out.money, amount)
  const src = SOURCES[out.source]
  document.querySelectorAll('[data-total]').forEach((el) => { el.textContent = amount })
  scene.dataset.money = out.money

  const note = out.refused ? NOTE.failed : NOTE.fine
  $('step2').className = out.refused ? 'bad' : 'good'
  $('step2').querySelector('em').textContent = out.refused ? 'Status 400' : 'Status 200'
  $('why').hidden = !out.refused
  $('note').className = out.refused ? 'note' : 'note fine'
  $('note-text').textContent = note.text
  $('note-link').textContent = note.link
  $('note-link').href = note.url

  $('slip').textContent = w.slip
  $('bubble').textContent = scene.dataset.open === 'true' ? w.bubble : 'Did my refund go through?'
  $('v-line').textContent = w.line
  $('v-more').textContent = more(out)
  $('v-tag').textContent = out.basis === 'quoted' ? `${src.who} says` : 'Our reading'
  const link = Object.assign(document.createElement('a'), { href: src.url, target: '_blank', rel: 'noopener', textContent: `“${src.quote}”` })
  $('v-src').replaceChildren(...(out.basis === 'quoted' ? [link] : ['No page says this outright. ', src.who + ': ', link]))

  $('s-refund').setAttribute('aria-checked', state.refund)
  $('s-cancel').setAttribute('aria-checked', state.cancelInShopify)
  $('s-refund').disabled = !state.cancelInShopify
  $('h-money').textContent = w.moved
  $('h-check').textContent = w.check
  $('h-stamp').textContent = w.stamp
  $('h-stamp').dataset.money = out.money
}

let timer
function open() {
  scene.dataset.open = 'true'
  $('ask').hidden = true
  $('verdict').hidden = false
  $('cover').hidden = true
  $('plate').classList.add('on')
  paint()
}
// The drawer shuts, the money changes, the drawer opens again.
function change(patch) {
  Object.assign(state, patch)
  clearTimeout(timer)
  if (scene.dataset.open !== 'true' || still.matches) { paint(); return }
  $('drawer').classList.add('shut')
  timer = setTimeout(() => { paint(); $('drawer').classList.remove('shut') }, 420)
}

$('keys').addEventListener('click', (e) => {
  const key = e.target.closest('[data-guess]')
  if (!key) return
  state.guess = key.dataset.guess
  document.querySelectorAll('[data-guess]').forEach((k) => k.setAttribute('aria-pressed', k === key))
  open()
})
$('s-refund').addEventListener('click', () => change({ refund: !state.refund, flipped: true }))
$('s-cancel').addEventListener('click', () => change({ cancelInShopify: !state.cancelInShopify, flipped: true }))
document.querySelectorAll('[name=pay]').forEach((r) => r.addEventListener('change', () => change({ captured: r.value === 'captured' })))
document.querySelectorAll('[name=first]').forEach((r) => r.addEventListener('change', () => change({ first: r.value })))
$('total').addEventListener('input', (e) => {
  const n = parseTotal(e.target.value)
  $('total-err').textContent = n ? '' : 'Use an amount like 64.50, up to 99,999.'
  e.target.setAttribute('aria-invalid', !n)
  if (n) { state.total = n; paint() }
})
paint()
