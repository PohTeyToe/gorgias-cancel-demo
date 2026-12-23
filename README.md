# Cancel safely

ShipHero's cancel can block Gorgias's refund step.

1. Gorgias's ShipHero page says that "in order for the shopper to receive a refund for their cancelled order, AI Agent must also use Cancel Shopify order."
2. ShipHero's cancel, unless told otherwise, cancels the order in Shopify too.
3. Shopify refuses to cancel an order that is already cancelled, so if ShipHero gets there first, that second step is refused. Unless ShipHero's cancel sent the money back, the customer is still owed.

This is a small step to use in place of the second one. It reads the order's money in Shopify and, if it can't finish, writes a note for the team:

> $180 charged. $0 refunded. The order says Cancelled. **Refund $180 once.**

**It has never run live.** It was built from public documents and tested against a stand-in store.

## Run it

Needs Node 22 or later.

```
npm install
npm run dev      # http://localhost:5300
npm test         # tests for the step
npm run matrix   # the 40 cases, compared with expected.json
npm run schema   # check every request against Shopify's live schema again
```

## What the step does

`step/cancel-safely.js`

1. Reads the order. If it's still open and no money has gone back, it asks Shopify to cancel with a full refund and `restock: true` (Shopify puts the items back in stock), then waits for that job to finish. Shopify makes every caller choose, so set it to false if your warehouse app keeps the stock count.
2. Reads the money again. Only records marked success or failure count. A refund or payment marked pending, awaiting response, unknown or error stops it, and so do totals that don't add up. It never trusts the reply alone.
3. If the order is cancelled and nothing went back, a person sends the missing refund. With `mayRefund` on, the step sends one itself and reads the order again. The switch covers only that separate refund: cancelling an open order always asks for the full refund, as Cancel Shopify order does.
4. Partial refunds, two payments, two currencies, a stuck job or no answer all stop with a note.

Why it reads the order instead of the error: Shopify lists eight error codes for a cancel and none means "already cancelled". [Shopify's own example](https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel) of that refusal uses `INVALID`, and [errors arrive inside a normal 200 reply](https://shopify.dev/docs/api/usage/response-codes).

## How it was checked

- **Requests:** all four are valid against Shopify's published Admin schema, version 2026-10, fetched on 2026-12-23. The parts used are saved in `schema/`.
- **40 cases:** card charged or on hold, ShipHero's two switches, which cancel lands first, a lost reply and a second send. When ShipHero leaves Shopify alone, its refund switch and the timing do nothing, so those repeats aren't counted. `evidence/EXPECTED.md` has the expected results and what changed since the first version.
- **Every payment record:** every transaction kind in Shopify's schema with every status, on its own and beside a paid order.
- **Every switch combination:** a separate refund goes out only when the switch is on and a cancelled order has had nothing back.
- **Lost replies:** 161 more runs, each losing one reply. None refunded twice or wrote a wrong note.

| 40 cases | Two-step action | My step, a person refunds | My step, sends a missing refund |
| --- | --- | --- | --- |
| Customer still owed | 4 | 4, each with a note giving the amount | 0 |
| Refunded twice | 0 | 0 | 0 |

The stand-in accepts a second refund and counts it, so the zeros don't lean on Shopify's own limit.

The tests run the real request text through GraphQL.js. The page uses a lighter stand-in that answers the same four requests by name, and a test checks both give the same result in every case.

## Limits

- The 4 are one setup (charged card, ShipHero cancels in Shopify, its refund switch off, ShipHero first) with four retry variants. This says nothing about how often it happens.
- **Not covered:** a refund by someone else that first shows up after the step stops watching. The step watches for about 6 seconds, longer if it had to cancel or refund first. If it then sends its own, only Shopify's default limit on refunding more than was paid stops a double.
- Resending is safe for 24 hours. After that Shopify forgets the key, and the step relies on reading the order first.
- If Shopify says the same refund is already in progress, the step doesn't resend. It watches, then asks a person to check.
- **Inferred:** with ShipHero's refund switch off, the customer is still owed. ShipHero's page describes the switch but doesn't say this outright, and states no default for it.
- **Unknown:** which switches Gorgias's built-in ShipHero step sends, how it reads Shopify's refusal, and which cancel lands first. The two-step action was scored with the refusal read both ways, and the owed count was the same.
- I haven't seen a Gorgias handover note. The page describes it from the docs, which say it links to the Action's event log. The log marks steps that worked "Status 200", and Shopify's refusal is also a 200, so it may show as a success. That is a possible reading, not something I observed.
- How long a Gorgias Action step may take isn't documented.

## Sources

- Gorgias: [ShipHero and AI Agent](https://docs.gorgias.com/en-US/support-actions-connect-ai-agent-to-shiphero-1022001), [custom Actions](https://docs.gorgias.com/en-US/create-actions-use-advanced-options-to-build-custom-actions-for-ai-agent-1060364), [event logs](https://docs.gorgias.com/en-US/view-event-logs-for-ai-agent-actions-1059784)
- ShipHero: [cancel switches](https://developer.shiphero.com/schema/types/cancel-order-input.html)
- Shopify: [orderCancel](https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel), [refundCreate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/refundCreate), [idempotency](https://shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency)

Independent work by Abdallah Safi, not affiliated with Gorgias, ShipHero or Shopify. Maya, her parcel and the price are samples. Fonts: Young Serif and Instrument Sans, SIL Open Font License (`public/fonts/`). GraphQL.js (MIT) is used in the tests only.
