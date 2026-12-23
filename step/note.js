export const cash = (thousandths, currency = 'USD') => {
  const n = thousandths / 1000
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(n) ? 0 : undefined }).format(n)
}

export function facts(order) {
  const $ = (n) => cash(n, order.currency)
  const label = order.cancelled ? 'The order says Cancelled.' : 'The order is still open.'
  if (order.charged) return [`${$(order.charged)} charged.`, `${$(order.refunded)} refunded.`, label]
  return ['Nothing charged.', order.onHold ? `${$(order.onHold)} still on hold.` : 'The hold is gone.', label]
}

/** What the next person needs: did money move, what the order says, and what to do first. */
export function writeNote(order, said) {
  if (!order) return { facts: ['The order couldn’t be read, so the money is unknown.'], first: 'Open the order’s payments before you refund.', said: null }
  const $ = (n) => cash(n, order.currency)
  const first = !order.cancelled ? 'Cancel it in Shopify, then check the payments.'
    : {
        owed: `Refund ${$(order.charged)} once.`,
        partial: `Check why only ${$(order.refunded)} went back before you send the rest.`,
        refunding: 'A refund is on its way. Don’t send another.',
        held: 'Check the hold is gone before you tell the customer.',
      }[order.money]
  return { facts: facts(order), first, said: said ?? null }
}
