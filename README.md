# Did Maya get her $180 back?

An order is cancelled at ShipHero, then a second step tries to cancel it in Shopify. The order says "Cancelled" whichever way ShipHero's refund switch is set. The money doesn't. You take the ticket, make the call and open the till.

Run it with Node: `npm run dev`, then open http://localhost:5300. Tests: `npm test`.

- **Quoted:** ShipHero's two cancel switches, Shopify's refusal message and hold release, and how Gorgias describes a failed step. Each is linked on the page.
- **Inferred:** with ShipHero's refund switch off and the card charged, the customer is still owed. No page says it outright. We also assume Gorgias logs Shopify's refusal as a failed step.
- **Unknown:** which cancel reaches Shopify first, and which switches Gorgias's built-in ShipHero step sends.
- **Sample:** Maya, the jacket and the price.

Nothing live is called. The rules are in `public/model.js`. Independent work by Abdallah Safi, not affiliated with Gorgias, ShipHero or Shopify. Fonts: Young Serif and Instrument Sans (SIL Open Font License).
