// A stand-in for one Shopify order. It is not Shopify: it follows the behaviour quoted in the README.
// `engine` turns a request into calls on this store: graphql-engine.js checks it against Shopify's saved types,
// and page-engine.js is the light one the page uses. A test runs every case through both.
const REFUSED = 'Cannot cancel an order that has already been canceled' // Shopify's own example, with code INVALID

/**
 * Amounts are in the buyer's currency. `payments` is a list like { hold: false, amount: 180 }.
 * `limit` turns on Shopify's default limit on refunding more than was paid. It is off unless a test asks for it.
 * `jobDelay`, `refundAppears`, `releaseAfter` and `noteAppears` (the staff note) are waits in ticks for the step's own cancel. null means never.
 */
export function createStore(engine, { payment = 'charged', amount = 180, payments = [{ hold: payment === 'hold', amount }], currency = 'USD', presentment = currency,
  jobDelay = 1, refundAppears = 0, releaseAfter = 0, noteAppears = 0, fault = null, limit = false } = {}) {
  const order = { id: 'gid://shopify/Order/1042', cancelledAt: null, cancellation: null }
  const transactions = []
  const jobs = new Map()
  const refundsByKey = new Map()
  let queue = []
  let ids = 0
  let clock = 0 // goes up with every record and every read, so a test can ask what the step could have seen
  let lastRead = 0
  const cents = (n) => Math.round(n * 100) / 100
  const add = (kind, value, { status = 'SUCCESS', parent = null, by = 'other', seen = null } = {}) => {
    const t = { id: `gid://shopify/OrderTransaction/${++ids}`, kind, status, gateway: 'sample_card', value, parent, by, seen, at: ++clock, holding: kind === 'AUTHORIZATION' && status === 'SUCCESS' }
    transactions.push(t)
    return t
  }
  for (const p of payments) add(p.hold ? 'AUTHORIZATION' : 'SALE', p.amount)

  const total = (kinds) => cents(transactions.filter((t) => kinds.includes(t.kind) && t.status === 'SUCCESS').reduce((n, t) => n + t.value, 0))
  const received = () => total(['SALE', 'CAPTURE'])
  const refunded = () => total(['REFUND'])
  const holding = () => transactions.filter((t) => t.holding)
  const bag = (n) => ({ presentmentMoney: { amount: n.toFixed(2) } })
  const later = (ticks, run) => { if (ticks === null) return; if (ticks) queue.push({ ticks, run }); else run() }
  const release = (hold, by) => { if (hold.holding) { hold.holding = false; add('VOID', hold.value, { parent: hold, by }) } }

  // One cancel, whoever asks for it. An authorized hold is released either way (quoted from Shopify).
  // `refundDelay`: the refund shows as pending first. `refundAppears`: it isn't on the order at all until later.
  function cancel({ refund, refundDelay = 0, refundAppears = 0, releaseAfter = 0, noteAppears = 0, by = 'other', staffNote = null, seen = null }) {
    if (order.cancelledAt) return { code: 'INVALID', message: REFUSED }
    order.cancelledAt = '2026-12-23T12:00:00Z'
    order.cancellation = { staffNote: null }
    later(noteAppears, () => { order.cancellation = { staffNote } })
    for (const hold of holding()) later(releaseAfter, () => release(hold, by))
    const value = cents(received() - refunded())
    if (refund && value > 0) later(refundAppears, () => {
      if (limit && refunded() + value > received()) return
      const t = add('REFUND', value, { status: refundDelay ? 'PENDING' : 'SUCCESS', by, seen })
      later(refundDelay, () => { t.status = 'SUCCESS' })
    })
    return null
  }

  const root = {
    order: ({ id }) => {
      if (id !== order.id) return null
      lastRead = ++clock
      return {
        ...order, capturable: !order.cancelledAt && holding().length > 0, currencyCode: currency, presentmentCurrencyCode: presentment,
        totalReceivedSet: bag(received()), totalRefundedSet: bag(refunded()),
        transactions: transactions.map(({ id, kind, status, gateway, value, parent }) => ({ id, kind, status, gateway, parentTransaction: parent && { id: parent.id }, amountSet: bag(value) })),
      }
    },
    node: ({ id }) => jobs.get(id) ?? null,
    orderCancel: ({ staffNote }) => {
      const refuse = (error) => ({ jobResult: null, orderCancelUserErrors: [error] })
      if (order.cancelledAt) return refuse({ code: 'INVALID', message: REFUSED })
      if (fault === 'no-refund-permission') return refuse({ code: 'NO_REFUND_PERMISSION', message: 'Stand-in: no permission to refund' })
      const job = { __typename: 'OrderCancelJobResult', id: `gid://shopify/OrderCancelJobResult/${++ids}`, done: false, status: 'STARTED', errors: [] }
      const seen = lastRead
      jobs.set(job.id, job)
      if (fault !== 'job-never-ends') later(jobDelay, () => {
        const error = fault === 'job-fails' ? { code: 'INTERNAL_ERROR', message: 'Stand-in: the cancel failed' } : cancel({ refund: true, refundAppears, releaseAfter, noteAppears, by: 'step', staffNote, seen })
          ?? (fault === 'job-cancels-but-errors' ? { code: 'INTERNAL_ERROR', message: 'Stand-in: the cancel failed' } : null)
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
      const seen = lastRead
      later(fault === 'refund-shows-late' ? 40 : 0, () => {
        const t = add('REFUND', value, { status: fault === 'refund-stays-pending' || fault === 'refund-fails-later' ? 'PENDING' : 'SUCCESS', by: 'step', seen })
        if (fault === 'refund-fails-later') later(20, () => { t.status = 'FAILURE' })
      })
      const reply = { refund: { id: `gid://shopify/Refund/${++ids}` }, userErrors: [] }
      refundsByKey.set(key, reply)
      return reply
    },
  }

  return {
    orderId: order.id,
    cancel, add, later, release,
    /** A refund someone else sent. */
    refundByHand: (value) => add('REFUND', value),
    tick() {
      queue.forEach((q) => { q.ticks-- })
      const due = queue.filter((q) => q.ticks <= 0)
      queue = queue.filter((q) => q.ticks > 0)
      due.forEach((q) => q.run())
    },
    settle() { while (queue.length) this.tick() },
    records: () => transactions,
    truth: () => ({
      cancelled: Boolean(order.cancelledAt), received: received(), refunded: refunded(), onHold: cents(holding().reduce((n, t) => n + t.value, 0)),
      money: refunded() > received() ? 'refundedTwice' : refunded() < received() ? 'owed' : holding().length ? 'held' : received() ? 'refunded' : 'released',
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
        after(call, body)
        if (lose(call)) throw new Error('Stand-in: reply lost')
        return body
      }
      return Object.assign(send, { calls })
    },
  }
}
