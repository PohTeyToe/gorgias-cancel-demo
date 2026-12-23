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
npm run random   # 100,000 random orders, about 35 seconds
npm run schema   # check every request against Shopify's live schema again
```

## What the step does

`step/cancel-safely.js`

1. Reads the order. If it's still open and no money has gone back, it asks Shopify to cancel with a full refund and `restock: true` (Shopify puts the items back in stock), then waits for that job to finish. It leaves a staff note on the cancel saying a refund was asked for. Shopify makes every caller choose, so set it to false if your warehouse app keeps the stock count.
2. Reads the money again. Only records marked success or failure count. A refund or payment marked pending, awaiting response, unknown or error stops it, and so do totals that don't add up. It never trusts the reply alone. A card hold only counts as gone when Shopify shows its release or capture.
3. If the order is cancelled and nothing went back, a person sends the missing refund. With `mayRefund` on, the step sends one itself and reads the order again, unless the staff note says an earlier run already asked for a refund. The switch covers only that separate refund: cancelling an open order always asks for the full refund, as Cancel Shopify order does.
4. Partial refunds, two payments, a hold that is still open, a stuck job or no answer all stop with a note.
5. Amounts are in the currency the buyer paid with, because [that is what Shopify refunds](https://help.shopify.com/en/manual/international/pricing/refunds). If the shop uses another currency, the note says so and a person sends the refund.

Why it reads the order instead of the error: Shopify lists eight error codes for a cancel and none means "already cancelled". [Shopify's own example](https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel) of that refusal uses `INVALID`, and [errors arrive inside a normal 200 reply](https://shopify.dev/docs/api/usage/response-codes).

## How it was checked

- **Requests:** all four are valid against Shopify's published Admin schema, version 2026-10, fetched on 2026-12-23. The parts used are saved in `schema/`.
- **40 cases:** card charged or on hold, ShipHero's two switches, which cancel lands first, a lost reply and a second send. When ShipHero leaves Shopify alone, its refund switch and the timing do nothing, so those repeats aren't counted. `evidence/EXPECTED.md` has the expected results and what changed since the first version.
- **Every payment record:** every transaction kind in Shopify's schema with every status, on its own and beside a paid order.
- **Every switch combination:** a separate refund goes out only when the switch is on and a cancelled order has had nothing back.
- **Lost replies:** 161 more runs, each losing one reply. None refunded twice or wrote a wrong note.
- **Reruns:** the step's own refund showing up between runs, during the second run, or never. No second refund was sent.
- **The page:** all 40 drawers in all three modes, checking that the headline, bubble, till and reason agree.
- **100,000 random orders:** lost replies, reruns, late refunds, odd records, several payments and other people refunding, all mixed (`evidence/random.mjs`, fixed seed). The stand-in had no limit on refunding too much.

| 100,000 random orders, 175,165 runs of the step | |
| --- | --- |
| Wrong amount sent or written | 0 |
| "Done" when it wasn't | 0 |
| Refunded twice, someone else's refund showed up late | 3,250, out of 26,227 refunds the step sent or asked for |
| Refunded twice, any other reason | 0 |

These orders are built to go wrong, so none of this is a rate for a real store.

| 40 cases | Two-step action | My step, a person refunds | My step, sends a missing refund |
| --- | --- | --- | --- |
| Customer still owed | 4 | 4, each with a note giving the amount | 0 |
| Refunded twice | 0 | 0 | 0 |

The stand-in accepts a second refund and counts it, so the zeros don't lean on Shopify's own limit.

The tests run the real request text through GraphQL.js. The page uses a lighter stand-in that answers the same four requests by name, and a test checks both give the same result in every case.

## Limits

- The 4 are one setup (charged card, ShipHero cancels in Shopify, its refund switch off, ShipHero first) with four retry variants. This says nothing about how often it happens.
- **The one remaining case:** if someone else, such as ShipHero or a teammate, has sent a refund that Shopify doesn't show until after the step's last look, the step can refund a second time. It watches for about 6 seconds, longer if it had to cancel or refund first. Shopify's default limit on refunding more than was paid should catch this, but I haven't tested that live. The page says so beside the switch. Leaving `mayRefund` off removes it for orders that were already cancelled.
- The rerun check needs Shopify to show the staff note by the rerun's last look at the order. The random run delays the note by a few seconds, not longer. If the cancellation details are missing, the step asks a person. I haven't seen this on a live store.
- Resending the step's own refund is safe for 24 hours. After that Shopify forgets the key, and the step relies on reading the order first.
- If Shopify says the same refund is already in progress, the step doesn't resend. It watches, then asks a person to check.
- **Inferred:** with ShipHero's refund switch off, the customer is still owed. ShipHero's page describes the switch but doesn't say this outright, and states no default for it.
- **Unknown:** which switches Gorgias's built-in ShipHero step sends, how it reads Shopify's refusal, and which cancel lands first. The two-step action was scored with the refusal read both ways, and the owed count was the same.
- I haven't seen a Gorgias handover note. The page describes it from the docs, which say it links to the Action's event log. The log marks steps that worked "Status 200" and steps that failed "Status 400". Shopify's refusal arrives as a 200, so it may show as a success. That is a possible reading, not something I observed.
- How long a Gorgias Action step may take isn't documented.

## Sources

- Gorgias: [ShipHero and AI Agent](https://docs.gorgias.com/en-US/support-actions-connect-ai-agent-to-shiphero-1022001), [custom Actions](https://docs.gorgias.com/en-US/create-actions-use-advanced-options-to-build-custom-actions-for-ai-agent-1060364), [event logs](https://docs.gorgias.com/en-US/view-event-logs-for-ai-agent-actions-1059784)
- ShipHero: [cancel switches](https://developer.shiphero.com/schema/types/cancel-order-input.html)
- Shopify: [orderCancel](https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCancel), [refundCreate](https://shopify.dev/docs/api/admin-graphql/latest/mutations/refundCreate), [refunds in local currencies](https://help.shopify.com/en/manual/international/pricing/refunds), [idempotency](https://shopify.dev/docs/apps/build/apis/graphql-admin/implementing-idempotency)

Independent work by Abdallah Safi, not affiliated with Gorgias, ShipHero or Shopify. Maya and the price are samples. Fonts: Young Serif and Instrument Sans, SIL Open Font License (`public/fonts/`). GraphQL.js (MIT) is used in the tests only.
