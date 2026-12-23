import { cancelSafely } from '../step/cancel-safely.js'
import { CANCEL_ORDER } from '../step/operations.js'
import { createStore } from './store.js'

export const METHODS = ['statusOnly', 'readsError', 'asksFirst', 'mayRefund']

// The documented second step: ask Shopify to cancel and refund, then take the reply at its word.
async function twoStep({ store, shopify, readsError }) {
  try {
    const { data, errors } = await shopify(CANCEL_ORDER, { orderId: store.orderId, staffNote: null })
    const refused = Boolean(errors?.length || data.orderCancel.orderCancelUserErrors.length)
    return { note: readsError && refused, reply: refused ? 'refused' : 'done' }
  } catch { return { note: true, reply: 'lost' } }
}

/** One order from start to finish: ShipHero's cancel, then one of the four methods. */
export async function runCase(engine, method, { payment, cancelInShopify, refundSwitch, first, amount = 180, currency = 'USD', loseReply = false, sentTwice = false }) {
  const store = createStore(engine, { payment, amount, presentment: currency })
  const shiphero = () => { if (cancelInShopify) store.cancel({ refund: refundSwitch }) }
  if (first === 'shiphero') shiphero()

  let lost = false
  const shopify = store.client({ lose: (call) => loseReply && call.change && !lost && (lost = true) })
  const tries = []
  for (let i = 0; i < (sentTwice ? 2 : 1); i++) {
    tries.push(method === 'asksFirst' || method === 'mayRefund'
      ? await cancelSafely({ orderId: store.orderId, shopify, mayRefund: method === 'mayRefund', wait: async () => store.tick() })
      : await twoStep({ store, shopify, readsError: method === 'readsError' }))
    store.settle()
  }
  if (first === 'step') shiphero()
  store.settle()
  return { ...tries.at(-1), tries, truth: store.truth(), calls: shopify.calls }
}

const both = [true, false]
// With ShipHero leaving Shopify alone, its refund switch is ignored and only one cancel reaches Shopify,
// so those settings don't make extra cases.
export const setups = ['charged', 'hold'].flatMap((payment) => [
  ...both.flatMap((refundSwitch) => ['shiphero', 'step'].map((first) => ({ payment, cancelInShopify: true, refundSwitch, first }))),
  { payment, cancelInShopify: false, refundSwitch: null, first: 'step' },
])
export const cases = setups.flatMap((s) => both.flatMap((loseReply) => both.map((sentTwice) => ({ ...s, loseReply, sentTwice }))))
