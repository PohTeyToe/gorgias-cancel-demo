# Expected outcomes

Every case starts with ShipHero cancelling a $180 order. Then one of these handles Shopify:

- **Two-step action:** the documented Cancel Shopify order step, which asks for a full refund.
- **My step, a person refunds:** `step/cancel-safely.js` with a missing refund left to a person.
- **My step, sends a missing refund:** the same step, allowed to send that refund itself.

## The 40 cases

- ShipHero also cancels in Shopify: card charged or on hold × its refund switch on or off × which cancel lands first × reply lost or not × sent once or twice = 32.
- ShipHero leaves Shopify alone: its refund switch is ignored (ShipHero's page says so) and only one cancel reaches Shopify, so card × reply lost × sent twice = 8.

Gorgias's docs don't say how a step reads Shopify's refusal, which arrives as a 200 reply with an error inside. So the two-step action is scored under both readings.

## Expected

| | Two-step, reads status only | Two-step, reads the error | My step, a person refunds | My step, sends a missing refund |
| --- | --- | --- | --- | --- |
| Customer owed at the end | 4 | 4 | 4 | 0 |
| Refunded twice | 0 | 0 | 0 | 0 |
| Cases that end in a note | 10 | 34 | 4 | 0 |

- The 4 owed cases are one setup: card charged, ShipHero cancels in Shopify, refund switch off, ShipHero first. A lost reply or a second send doesn't change the money.
- The stand-in accepts a second refund and counts it. It does not apply Shopify's own limit here.
- The two-step note counts follow from how the comparison was modelled, so they are kept here and not used as a result.
- My step's note must state the same charged and refunded amounts as the store every time.

`expected.json` lists the 10 setups. These counts cover combinations, not how often each happens in a real store.

## Changes

- 2026-12-23, first version: 64 cases. 24 of them repeated others, because two settings do nothing when ShipHero leaves Shopify alone. The owed counts were the same: 4, 4, 4, 0.
- 2026-12-23, this version: the 40 distinct cases, a stand-in that allows double refunds, and no score for what the two-step note says.
