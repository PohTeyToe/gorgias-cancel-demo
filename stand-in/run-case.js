import { cancelSafely } from '../step/cancel-safely.js'
import { CANCEL_ORDER } from '../step/operations.js'
import { createStore } from './store.js'

export const METHODS = ['statusOnly', 'readsError', 'asksFirst', 'mayRefund']

// The documented second step: ask Shopify to cancel and refund, then take the reply at its word.
async function twoStep({ store, shopify, readsError }) {
  try {
    const { data, errors } = await shopify(CANCEL_ORDER, { orderId: store.orderId })
    const refused = errors?.length || data.orderCancel.orderCancelUserErrors.length
    return { note: readsError && refused ? 'generic' : null, refused: Boolean(refused) }
  } catch { return { note: 'generic', refused: false } }
}

/** One order from start to finish: ShipHero's cancel, then one of the four methods. */
export async function runCase(sdl, method, { payment, cancelInShopify, refundSwitch, first, amount = 180, loseReply = false, sentTwice = false }) {
  const store = createStore(sdl, { payment, amount })
  const shiphero = () => { if (cancelInShopify) store.cancel({ refund: refundSwitch }) }
  if (first === 'shiphero') shiphero()

  let lost = false
  const shopify = store.client({ lose: (call) => loseReply && call.change && !lost && (lost = true) })
  let result
  for (let i = 0; i < (sentTwice ? 2 : 1); i++) {
    result = method === 'asksFirst' || method === 'mayRefund'
      ? await cancelSafely({ orderId: store.orderId, shopify, mayRefund: method === 'mayRefund', wait: async () => store.tick() })
      : await twoStep({ store, shopify, readsError: method === 'readsError' })
    store.settle()
  }
  if (first === 'step') shiphero()
  store.settle()
  return { ...result, truth: store.truth(), calls: shopify.calls }
}

const both = [true, false]
export const setups = ['charged', 'hold'].flatMap((payment) => both.flatMap((cancelInShopify) => both.flatMap((refundSwitch) =>
  ['shiphero', 'step'].map((first) => ({ payment, cancelInShopify, refundSwitch, first })))))
export const cases = setups.flatMap((s) => both.flatMap((loseReply) => both.map((sentTwice) => ({ ...s, loseReply, sentTwice }))))
