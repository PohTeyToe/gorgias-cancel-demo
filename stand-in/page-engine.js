// The page's light engine: it answers the step's four requests by name, without loading a GraphQL library.
const answer = {
  OrderMoney: (root, v) => ({ order: root.order(v) }),
  CancelOrder: (root, v) => ({ orderCancel: root.orderCancel(v) }),
  CancelResult: (root, v) => ({ node: root.node(v) }),
  RefundOrder: (root, v) => ({ refundCreate: root.refundCreate(v) }),
}
export const pageEngine = async ({ name, variables, root }) => ({ data: answer[name](root, variables) })
