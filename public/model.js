// A small model of the quoted documents. It calls nothing live.
const SH_INPUT = 'https://developer.shiphero.com/schema/types/cancel-order-input.html'
const SHOPIFY = 'https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel'
const GORGIAS_SHOPIFY = 'https://docs.gorgias.com/en-US/ai-agent-actions-make-changes-to-shopify-orders-757792'

export const SOURCES = {
  refund: { who: 'ShipHero', url: SH_INPUT, quote: 'if the payment was already captured, a refund is issued instead' },
  void: { who: 'ShipHero', url: SH_INPUT, quote: 'if the payment was authorized but not yet captured, the authorization is voided' },
  attempt: { who: 'ShipHero', url: SH_INPUT, quote: "Whether to attempt to reverse the order's payment on the sales platform when cancelling the order" },
  skipped: { who: 'ShipHero', url: SH_INPUT, quote: 'When set to false, the connected sales platform cancellation is skipped and void_on_platform is ignored.' },
  refused: { who: 'Shopify', url: SHOPIFY, quote: 'Cannot cancel an order that has already been canceled' },
  release: { who: 'Shopify', url: SHOPIFY, quote: 'that hold will be automatically released when the order is cancelled, even if you choose not to refund other payments' },
  stepTwo: { who: 'Gorgias', url: GORGIAS_SHOPIFY, quote: 'The shopper gets a refund for the full amount paid' },
}

/**
 * cancelInShopify: ShipHero's cancel_on_platform. refund: ShipHero's void_on_platform.
 * captured: was the card charged, or only authorized.
 * first: which cancel reaches Shopify first. The documents don't say.
 */
export function settle({ cancelInShopify, refund, captured, first }) {
  const refused = cancelInShopify && first === 'shiphero'
  if (!refused) {
    return captured
      ? { refused, money: 'refunded', basis: 'quoted', source: 'stepTwo' }
      : { refused, money: 'released', basis: 'quoted', source: 'release' }
  }
  if (refund) {
    return captured
      ? { refused, money: 'refunded', basis: 'quoted', source: 'refund' }
      : { refused, money: 'released', basis: 'quoted', source: 'void' }
  }
  return captured
    ? { refused, money: 'owed', basis: 'inferred', source: 'attempt' }
    : { refused, money: 'released', basis: 'inferred', source: 'release' }
}

/** A plain dollar amount from $0.01 to $99,999.99, or null. */
export function parseTotal(text) {
  const t = String(text).trim()
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

export const money = (n) => '$' + n.toLocaleString('en-US', Number.isInteger(n) ? {} : { minimumFractionDigits: 2 })
