# Expected outcomes, written before the first run

Every case starts with ShipHero cancelling a $180 order. Then one of these handles Shopify:

- **Two-step action:** the documented Cancel Shopify order step, which asks for a full refund.
- **Safe step, asks first:** `step/cancel-safely.js` with refunding after a cancel left to a person.
- **Safe step, may refund:** the same step, allowed to send that refund itself.

64 cases = card charged or only on hold × ShipHero also cancels in Shopify or not × ShipHero's refund switch on or off × ShipHero's or the step's cancel lands first × reply to the first change lost or not × step sent once or twice.

Gorgias's docs don't say how a step reads Shopify's refusal, which arrives as a 200 reply with an error inside. So the two-step action is scored under both readings.

## Expected

| | Two-step, reads status only | Two-step, reads the error | Safe step, asks first | Safe step, may refund |
| --- | --- | --- | --- | --- |
| Customer owed at the end | 4 | 4 | 4 | 0 |
| Owed, and no note says so | 4 | 4 | 0 | 0 |
| Refunded twice | 0 | 0 | 0 | 0 |
| Cases that end in a note | 16 | 52 | 4 | 0 |

- The 4 owed cases are one setup: card charged, ShipHero cancels in Shopify, refund switch off, ShipHero first. A lost reply or a second send doesn't change the money.
- I expect no double refund before or after, because Shopify refuses to refund more than was paid by default.
- In all 64 cases the safe step's note must state the same charged and refunded amounts as the store.

`expected.json` lists the 16 setups. These counts cover combinations, not how often each happens in a real store.
