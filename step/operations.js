// Every request the step sends. `npm run schema` checks these against Shopify's live published schema.

// Left on every order this step cancels, so a later run knows a full refund was already asked for.
export const STAFF_NOTE = 'cancel-safely: cancelled with a full refund requested. Check for that refund before sending another.'

// Amounts are read in the buyer's currency, because that is what Shopify refunds.
export const READ_ORDER = `query OrderMoney($id: ID!) {
  order(id: $id) {
    id
    cancelledAt
    cancellation { staffNote }
    capturable
    currencyCode
    presentmentCurrencyCode
    totalReceivedSet { presentmentMoney { amount } }
    totalRefundedSet { presentmentMoney { amount } }
    transactions(first: 50) { id kind status gateway parentTransaction { id } amountSet { presentmentMoney { amount } } }
  }
}`

export const CANCEL_ORDER = `mutation CancelOrder($orderId: ID!, $staffNote: String) {
  orderCancel(orderId: $orderId, reason: CUSTOMER, restock: true, refundMethod: { originalPaymentMethodsRefund: true }, staffNote: $staffNote) {
    jobResult { id }
    orderCancelUserErrors { code message }
  }
}`

export const CANCEL_RESULT = `query CancelResult($id: ID!) {
  node(id: $id) { ... on OrderCancelJobResult { done status errors { code message } } }
}`

export const REFUND_ORDER = `mutation RefundOrder($input: RefundInput!, $key: String!) {
  refundCreate(input: $input) @idempotent(key: $key) {
    refund { id }
    userErrors { message }
  }
}`

export const OPERATIONS = { READ_ORDER, CANCEL_ORDER, CANCEL_RESULT, REFUND_ORDER }
