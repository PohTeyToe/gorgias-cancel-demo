// Every request the step sends. `npm run schema` checks these against Shopify's live published schema.
export const READ_ORDER = `query OrderMoney($id: ID!) {
  order(id: $id) {
    id
    cancelledAt
    capturable
    currencyCode
    presentmentCurrencyCode
    totalReceivedSet { shopMoney { amount } }
    totalRefundedSet { shopMoney { amount } }
    transactions(first: 50) { id kind status gateway amountSet { shopMoney { amount } } }
  }
}`

export const CANCEL_ORDER = `mutation CancelOrder($orderId: ID!) {
  orderCancel(orderId: $orderId, reason: CUSTOMER, restock: true, refundMethod: { originalPaymentMethodsRefund: true }) {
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
