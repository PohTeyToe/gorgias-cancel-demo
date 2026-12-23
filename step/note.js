export const cash = (thousandths, currency = 'USD') => {
  const n = thousandths / 1000
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(n) ? 0 : undefined }).format(n)
}

// Every amount is in the currency the buyer paid with.
export function facts(order) {
  const $ = (n) => cash(n, order.currency)
  const lines = [order.charged ? `${$(order.charged)} charged.` : order.money === 'settling' ? 'Nothing charged yet.' : 'Nothing charged.']
  if (order.charged || order.refunded) lines.push(`${$(order.refunded)} refunded.`)
  if (order.onHold) lines.push(`${$(order.onHold)} ${order.cancelled ? 'may still be' : 'is'} on hold.`)
  else if (order.money === 'released' && order.hadHold) lines.push('The hold is gone.')
  if (!order.oneCurrency) lines.push(`The shop is in ${order.shopCurrency}. The buyer pays in ${order.currency}.`)
  if (order.why) lines.push(order.why)
  lines.push(order.cancelled ? 'The order says Cancelled.' : 'The order is still open.')
  return lines
}

/** What the next person needs: did money move, what the order says, and what to do first. */
export function writeNote(order, { said, triedRefund } = {}) {
  if (!order) return { facts: ['The order couldn’t be read, so the money is unknown.'], first: 'Open the order’s payments before you refund.', said: said ?? null }
  const $ = (n) => cash(n, order.currency)
  const { cancelled, oneCurrency, currency } = order
  const thenHold = order.onHold ? ` Then check the ${$(order.onHold)} hold is gone.` : ''
  const refund = triedRefund
    ? `Check if the ${$(order.charged)} refund went through. If not, refund ${oneCurrency ? 'once' : `the full amount in ${currency}, once`}.`
    : oneCurrency ? `Refund ${$(order.charged)} once.` : `Refund the full ${$(order.charged)} they paid, in ${currency}, once.`
  const first = {
    refunding: 'A refund may be on its way. Don’t send another.',
    settling: 'Don’t refund yet. Check the payment in Shopify.',
    unclear: 'Check the payments in Shopify before any refund.',
  }[order.money] ?? (!cancelled
    ? order.refunded ? 'Check the payments before you cancel. Cancelling could refund again.' : 'Cancel it in Shopify, then check the payments.'
    : { owed: refund, partial: `Check why only ${$(order.refunded)} went back before you send the rest.`, held: `Check the ${$(order.onHold)} hold is gone before you tell the customer.` }[order.money] + (order.money === 'held' ? '' : thenHold))
  return { facts: facts(order), first, said: said ?? null }
}
