# Cancel safely

An order can say "Cancelled" while the customer is still owed their money. This is a small step that runs after a warehouse app (here, ShipHero) cancels an order. It reads the order's money in Shopify, refunds at most once, and writes a handover note when it can't finish:

> $180 charged. $0 refunded. The order says Cancelled. **Refund $180 once.**

The page puts that note beside the one Gorgias's docs describe, with a till that shows where the money is. Your own total, payment state and switches run the step's real code in the browser.

## Run it

Needs Node 22 or later.

```
npm install
npm run dev      # http://localhost:5300
npm test         # tests for the step
npm run matrix   # the 64 cases, compared with what was expected
npm run schema   # check every request against Shopify's live schema again
```

## What the step does

`step/cancel-safely.js`

1. Reads the order. If it's still open, asks Shopify to cancel and refund, then waits for that job to finish.
2. Reads the money again: charged, refunded, on hold, or a refund on its way. It never trusts the reply alone.
3. If the order is cancelled and nothing went back, it asks a person. With `mayRefund` on, it sends one refund with a fixed key and reads the order again.
4. Partial refunds, two payments, two currencies, a stuck job or no answer all stop with a note.

Why it reads the order instead of the error: Shopify lists eight error codes for a cancel and none means "already cancelled". [Shopify's own example](https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel) of that refusal uses `INVALID`, and [errors arrive inside a normal 200 reply](https://shopify.dev/docs/api/usage/response-codes).

## How it was checked

- **Requests:** all four are valid against Shopify's published Admin schema, version 2026-10, fetched on 2026-12-23. The parts used are saved in `schema/`.
- **64 cases:** card charged or on hold, both ShipHero switches, which cancel lands first, a lost reply, and a second send. The expected outcomes were committed before the first run (`evidence/EXPECTED.md`), and the run matched them.
- **Lost replies:** 269 more runs, each losing one reply. None refunded twice or wrote a wrong note.

| 64 cases | Two-step action | Safe step, asks first | Safe step, may refund |
| --- | --- | --- | --- |
| Customer still owed | 4 | 4 | 0 |
| Owed, and no note says so | 4 | 0 | 0 |
| Refunded twice | 0 | 0 | 0 |

## Limits

- The store is a stand-in written from the quoted documents. The step has never run against a live Shopify, ShipHero or Gorgias account.
- The 4 are one setup out of 16 (charged card, ShipHero cancels in Shopify, its refund switch off, ShipHero first), each with four retry variants. This says nothing about how often it happens.
- No double refund appeared with the two-step action either. Shopify's default limit on refunding more than was paid already covers that.
- **Inferred:** with ShipHero's refund switch off, the customer is still owed. ShipHero's page describes the switch but doesn't say this outright.
- **Unknown:** which switches Gorgias's built-in ShipHero step sends, how it reads Shopify's refusal, and which cancel lands first. The two-step action was scored both ways, and the owed count was the same.
- Gorgias's docs describe the handover note but don't show one. They say it links to the event log, where a person can look further.
- The step watches an unsettled order for about 6 seconds, longer if it had to cancel or refund first. How long a Gorgias Action step may take isn't documented.

## Sources

- ShipHero: [cancel switches](https://developer.shiphero.com/schema/types/cancel-order-input.html)
- Shopify: [orderCancel](https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel), [refundCreate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/refundCreate), [idempotency](https://shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency)
- Gorgias: [custom Actions](https://docs.gorgias.com/en-US/create-actions-use-advanced-options-to-build-custom-actions-for-ai-agent-1060364), [event logs](https://docs.gorgias.com/en-US/view-event-logs-for-ai-agent-actions-1059784)

Independent work by Abdallah Safi, not affiliated with Gorgias, ShipHero or Shopify. Maya, the jacket and the price are samples. Fonts: Young Serif and Instrument Sans (SIL Open Font License).
