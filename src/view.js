// What the desk says for one result. Kept apart from the page so a test can read all 40 drawers in every mode.
import { cash, facts } from '../step/note.js'

const SHIPHERO = 'https://developer.shiphero.com/schema/types/cancel-order-input.html'
const SHOPIFY = 'https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel'
const QUOTES = {
  refund: ['ShipHero says', 'if the payment was already captured, a refund is issued instead', SHIPHERO],
  void: ['ShipHero says', 'if the payment was authorized but not yet captured, the authorization is voided', SHIPHERO],
  release: ['Shopify says', 'that hold will be automatically released when the order is cancelled', SHOPIFY],
  owed: ['My reading', 'Whether to attempt to reverse the order\'s payment', SHIPHERO],
}
const MONEY = { owed: 'money still owed', refunded: 'refunded', released: 'nothing charged', held: 'money on hold', refunding: 'refund on its way', partial: 'partly refunded', settling: 'payment still settling', unclear: 'records unclear' }
const TRAIL = {
  read: (t) => `Read the order: ${t.cancelled ? 'cancelled' : 'still open'}, ${MONEY[t.money]}`,
  cancel: (t) => `Asked Shopify to cancel: ${t.said}`,
  ask: () => 'Asked if the cancel had finished',
  refund: (t) => `Sent one refund: ${t.said}`,
}

export const shipheroFirst = (state) => state.cancelInShopify && state.first === 'shiphero'

export function view(state, { mine, plain }) {
  const amount = cash(state.amount * 1000, state.currency)
  // In the two-step view nothing on the desk was done by my step. It only shows the note my step writes for that order.
  const twoStep = state.method === 'readsError'
  const { money } = (twoStep ? plain : mine).truth
  // Every run counts: the last one may only have read what an earlier one did.
  const sent = mine.tries.some((run) => run.trail.some((t) => t.did === 'refund'))
  const ours = twoStep ? !shipheroFirst(state) : mine.order.ours

  const [tag, text, url] = sent ? ['My step', 'It refunded once, then read the order again to be sure.']
    : ours ? (money !== 'refunded' ? QUOTES.release : twoStep ? ['Two-step action', 'Cancel Shopify order cancelled it and refunded her.'] : ['My step', 'It cancelled the order, asked for the refund and checked it arrived.'])
      : money === 'released' ? (state.refundSwitch ? QUOTES.void : QUOTES.release)
        : money === 'refunded' ? QUOTES.refund : QUOTES.owed

  const lines = mine.note?.facts ?? facts(mine.order)
  const reply = plain.tries.at(-1).reply
  return {
    amount, money,
    headline: { owed: `Maya is still owed ${amount}.`, refunded: `Maya has her ${amount} back.`, released: 'Maya was never charged.' }[money],
    bubble: (open) => ({ owed: open ? 'Still waiting.' : `Where’s my ${amount}?`, refunded: 'Got it, thanks!', released: 'Never charged. Phew.' })[money],
    till: { owed: `Maya’s ${amount}`, refunded: 'Refunded', released: 'Hold released' }[money],
    reason: { tag, text, url, lead: tag === 'My reading' ? 'With ShipHero’s refund off, she’s owed. No page says it outright. ' : '' },
    facts: lines,
    first: mine.note?.first ?? null,
    mini: mine.done ? `No note needed. ${lines.slice(0, 2).join(' ')}` : `${lines.slice(0, 2).join(' ')} ${mine.note.first}`,
    // The money switch only matters when the order was cancelled with nothing back.
    mayNow: money === 'owed' ? (state.method !== 'mayRefund' ? 'Off: a person sends it' : mine.order.oneCurrency ? 'On' : 'On, but a person handles two currencies')
      : sent ? 'On: it sent one'
        : money === 'released' ? 'Not needed: never charged' : ours ? 'Not needed: the cancel refunded her' : 'Not needed: ShipHero refunded her',
    steps: [['Cancel in ShipHero', 'Done', ''], ...plain.tries.map((t, i) => [
      i ? 'Second try' : 'Cancel Shopify order',
      { done: 'Done', refused: 'Refused', lost: 'No reply' }[t.reply],
      t.reply === 'lost' ? 'The reply got lost' : t.reply === 'refused' ? (shipheroFirst(state) ? 'ShipHero already cancelled it' : 'The first try already cancelled it') : '',
    ])],
    noted: Boolean(plain.note), refused: reply === 'refused',
    runs: mine.tries.map((run) => run.trail.map((t) => TRAIL[t.did](t)).filter((t, i, all) => t !== all[i - 1])),
  }
}
