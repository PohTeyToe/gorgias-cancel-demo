// A stand-in for one Shopify order. It is not Shopify: it follows the behaviour quoted in the README.
// `engine` turns a request into calls on this store: graphql-engine.js checks it against Shopify's saved types,
// and page-engine.js is the light one the page uses. A test runs every case through both.

const REFUSED = 'Cannot cancel an order that has already been canceled' // Shopify's own example, with code INVALID

export function createStore(engine, { payment = 'charged', amount = 180, currency = 'USD', presentment = currency, payments = 1, jobDelay = 1, fault = null, limit = false } = {}) {
  const order = { id: 'gid://shopify/Order/1042', cancelledAt: null }
  const transactions = []
  const jobs = new Map()
  const refundsByKey = new Map()
  let queue = []
  let ids = 0
  const charged = payment === 'charged'
  const add = (kind, value, status = 'SUCCESS') => {
    const t = { id: `gid://shopify/OrderTransaction/${++ids}`, kind, status, gateway: 'sample_card', value }
    transactions.push(t)
    return t
  }
  for (let i = 0; i < payments; i++) add(charged ? 'SALE' : 'AUTHORIZATION', amount / payments)

  const total = (kinds) => transactions.filter((t) => kinds.includes(t.kind) && t.status === 'SUCCESS').reduce((n, t) => n + t.value, 0)
  const received = () => total(['SALE', 'CAPTURE'])
  const refunded = () => total(['REFUND'])
  const bag = (n) => ({ shopMoney: { amount: n.toFixed(2) } })
  const later = (ticks, run) => { if (ticks) queue.push({ ticks, run }); else run() }

  // One cancel, whoever asks for it. An authorized hold is released either way (quoted from Shopify).
  // `refundDelay`: the refund shows as pending first. `refundAppears`: it isn't on the order at all until later.
  function cancel({ refund, refundDelay = 0, refundAppears = 0 }) {
    if (order.cancelledAt) return { code: 'INVALID', message: REFUSED }
    order.cancelledAt = '2026-12-23T12:00:00Z'
    if (!charged) add('VOID', amount)
    else if (refund && refundAppears) later(refundAppears, () => { if (!limit || refunded() < received()) add('REFUND', amount) })
    else if (refund) {
      const t = add('REFUND', amount - refunded(), refundDelay ? 'PENDING' : 'SUCCESS')
      later(refundDelay, () => { t.status = 'SUCCESS' })
    }
    return null
  }

  const root = {
    order: ({ id }) => id !== order.id ? null : {
      ...order,
      capturable: !charged && !order.cancelledAt, currencyCode: currency, presentmentCurrencyCode: presentment,
      totalReceivedSet: bag(received()), totalRefundedSet: bag(refunded()),
      transactions: transactions.map((t) => ({ ...t, amountSet: bag(t.value) })),
    },
    node: ({ id }) => jobs.get(id) ?? null,
    orderCancel: () => {
      const refuse = (error) => ({ jobResult: null, orderCancelUserErrors: [error] })
      if (order.cancelledAt) return refuse({ code: 'INVALID', message: REFUSED })
      if (fault === 'no-refund-permission') return refuse({ code: 'NO_REFUND_PERMISSION', message: 'Stand-in: no permission to refund' })
      const job = { __typename: 'OrderCancelJobResult', id: `gid://shopify/OrderCancelJobResult/${++ids}`, done: false, status: 'STARTED', errors: [] }
      jobs.set(job.id, job)
      if (fault !== 'job-never-ends') later(jobDelay, () => {
        const error = fault === 'job-fails' ? { code: 'INTERNAL_ERROR', message: 'Stand-in: the cancel failed' } : cancel({ refund: true })
        Object.assign(job, { done: true, status: error ? 'FAILED' : 'SUCCEEDED', errors: error ? [error] : [] })
      })
      return { jobResult: job, orderCancelUserErrors: [] }
    },
    refundCreate: ({ input, key }) => {
      if (!key) throw new Error('Stand-in: refundCreate needs an idempotency key')
      if (refundsByKey.has(key)) return refundsByKey.get(key)
      const refuse = (message) => ({ refund: null, userErrors: [{ message }] })
      if (fault === 'no-refund-permission' || fault === 'refund-refused') return refuse('Stand-in: the refund was refused')
      if (fault === 'key-in-use') return refuse('This request is currently in progress, please try again.') // Shopify's own wording
      const value = input.transactions.reduce((n, t) => n + Number(t.amount), 0)
      if (limit && !input.allowOverRefunding && value + refunded() > received()) return refuse('Stand-in: more than was paid')
      add('REFUND', value, fault === 'refund-stays-pending' ? 'PENDING' : 'SUCCESS')
      const reply = { refund: { id: `gid://shopify/Refund/${++ids}` }, userErrors: [] }
      refundsByKey.set(key, reply)
      return reply
    },
  }

  return {
    orderId: order.id,
    cancel,
    /** A refund someone else sent. */
    refundByHand: (value) => add('REFUND', value),
    tick() {
      queue.forEach((q) => { q.ticks-- })
      const due = queue.filter((q) => q.ticks <= 0)
      queue = queue.filter((q) => q.ticks > 0)
      due.forEach((q) => q.run())
    },
    settle() { while (queue.length) this.tick() },
    truth: () => ({
      cancelled: Boolean(order.cancelledAt), received: received(), refunded: refunded(),
      money: received() === 0 ? (order.cancelledAt ? 'released' : 'held') : refunded() > received() ? 'refundedTwice' : refunded() === received() ? 'refunded' : 'owed',
    }),
    /** `lose(call)` returns true when the reply to that call should go missing. The call still takes effect. `drop(call)` stops the call itself. */
    client({ lose = () => false, drop = () => false, after = () => {} } = {}) {
      const calls = []
      const send = async (query, variables) => {
        const call = { n: calls.length + 1, name: /\b(?:query|mutation) (\w+)/.exec(query)[1], change: query.startsWith('mutation'), variables }
        calls.push(call)
        if (drop(call)) throw new Error('Stand-in: request never arrived')
        const body = JSON.parse(JSON.stringify(await engine({ name: call.name, query, variables, root })))
        if (body.errors) call.errors = body.errors
        after(call)
        if (lose(call)) throw new Error('Stand-in: reply lost')
        return body
      }
      return Object.assign(send, { calls })
    },
  }
}
