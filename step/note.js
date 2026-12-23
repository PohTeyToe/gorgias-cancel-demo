export const cash = (thousandths, currency = 'USD') => {
  const n = thousandths / 1000
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(n) ? 0 : undefined }).format(n)
}

export function facts(order) {
  const $ = (n) => cash(n, order.currency)
  const lines = [order.charged ? `${$(order.charged)} charged.` : order.money === 'settling' ? 'Nothing charged yet.' : 'Nothing charged.']
  if (order.charged || order.refunded) lines.push(`${$(order.refunded)} refunded.`)
  if (order.money === 'held') lines.push(`${$(order.onHold)} may still be on hold.`)
  if (order.money === 'released' && order.hadHold) lines.push('The hold is gone.')
  if (order.why) lines.push(order.why)
  lines.push(order.cancelled ? 'The order says Cancelled.' : 'The order is still open.')
  return lines
}

/** What the next person needs: did money move, what the order says, and what to do first. */
export function writeNote(order, { said, triedRefund } = {}) {
  if (!order) return { facts: ['The order couldn’t be read, so the money is unknown.'], first: 'Open the order’s payments before you refund.', said: said ?? null }
  const $ = (n) => cash(n, order.currency)
  const open = !order.cancelled
  const first = {
    refunding: 'A refund may be on its way. Don’t send another.',
    settling: 'Don’t refund yet. Check the payment in Shopify.',
    unclear: 'Check the payments in Shopify before any refund.',
    refunded: open && 'Check the payments before you cancel. Cancelling could refund again.',
    partial: open ? 'Check the payments before you cancel. Cancelling could refund again.' : `Check why only ${$(order.refunded)} went back before you send the rest.`,
    held: !open && 'Check the hold is gone before you tell the customer.',
    owed: !open && (triedRefund ? `Check if the ${$(order.charged)} refund went through. If not, refund once.` : `Refund ${$(order.charged)} once.`),
  }[order.money] || 'Cancel it in Shopify, then check the payments.'
  return { facts: facts(order), first, said: said ?? null }
}
