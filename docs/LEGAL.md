# Legal & regulatory notes (India / Maharashtra)

> **Not legal advice.** This document records the questions an operator must take to a lawyer before
> launching. The in-app legal pages are templates and must be reviewed and adapted.

## The product boundary

OpenRide is positioned as a **discovery and communication tool**:

- It does not arrange, dispatch, assign, accept, confirm, cancel or complete trips.
- It does not price, quote, suggest or collect any fare, contribution or commission.
- It does not operate a wallet, escrow, UPI integration or payment gateway.
- It does not verify identity, licences or insurance.
- Only two-wheelers may register.

This boundary is enforced in code, not just in copy: there is no booking entity, no fare fields, no
payment code, and rider availability can only be changed by the rider.

## What that does *not* mean

**OpenRide must not be described as exempt from transport law.** A platform that merely avoids
booking mechanics is still operated in a jurisdiction with rules about carrying passengers for
consideration. Operators and users should assume the following are live questions:

1. **Motor Vehicles Act, 1988** and the **Central Motor Vehicles Rules, 1989** — licences, vehicle
   registration, insurance, fitness, helmet requirements, pillion limits.
2. **Maharashtra Motor Vehicles Rules, 1989** and state/municipal notifications — local permits,
   restrictions, and any rules on carrying passengers.
3. **Motor Vehicle Aggregator Guidelines, 2020** — applicability hinges on whether the service
   "aggregates" ride requests for a fare. OpenRide's design (no booking, no pricing, no dispatch of a
   specific vehicle) is intended to keep it outside that definition, but *applicability is a legal
   determination*, not a product claim. Some states have their own aggregator rules with broader tests.
4. **IT Act, 2000** and the **IT (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021** —
   as an intermediary hosting user communication, an operator needs published terms, a grievance
   officer, response timelines, and a takedown process.
5. **Digital Personal Data Protection Act, 2023** — notice and consent, purpose limitation, data
   minimisation, erasure on withdrawal, breach notification, grievance redressal, and (for
   significant data fiduciaries) additional obligations. The privacy design here is deliberately
   minimal to make compliance tractable.
6. **Consumer Protection (E-Commerce) Rules, 2020** — may apply to intermediary disclosures, depending
   on how the operator presents the service.
7. **Insurance and liability** — who is responsible if something goes wrong between two users? The
   terms say the users are; an operator should confirm that holds, and consider whether the entity
   needs its own cover.

## Operator checklist before launch

- [ ] Have counsel review `/legal/terms`, `/legal/privacy`, `/legal/safety`; add entity name, address,
      grievance officer and contact details.
- [ ] Publish a grievance redressal mechanism with acknowledgement and resolution timelines.
- [ ] Decide explicitly whether the service is "free discovery" (current design) or something else — and
      if the latter, obtain the permits that follow.
- [ ] Confirm the two-wheeler categories allowed in your state and any helmet/pillion rules to surface
      in the UI copy.
- [ ] Add a local emergency-services line to the safety page (currently generic).
- [ ] Keep a Data Processing impact note: what is stored, where, for how long (see `docs/PRIVACY.md`).
- [ ] Register a security contact and a breach-response runbook (see `SECURITY.md`).

## Draft copy for the in-app disclaimer

> OpenRide is not a transport service provider and does not arrange, price, dispatch or confirm trips.
> Users are solely responsible for their own decisions, including whether to travel together and on what
> terms. Nothing here is legal advice; operators should obtain their own advice on applicable Indian and
> State regulations, including the Motor Vehicles Act, 1988 and the Maharashtra Motor Vehicles Rules,
> 1989.
