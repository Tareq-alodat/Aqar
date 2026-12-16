## Docs — one active lister per property (2026-12-16)

- Owner decision recorded in SPEC §40.1a and wherever the spec assumed several listers per property (§4.3, §4.4, §7, §18, §20.1, §21, §22.3, §22.4, §23, §29.6, §40.1, §40.1a): a property has **at most one active lister** at a time.
- Uniqueness becomes one active listing per (property, transaction kind), whoever the lister; the same lister may still list a property for sale and for rent. A submit that breaks it is refused with `409 listing_duplicate_offer` and neutral wording.
- A lister never sees or searches another lister's property or listing. Possible matches with another lister's property are a staff-only flag at review (approve / return with a neutral reason / ownership transfer or dispute).
- The duplicate-match screen joins only the same lister's properties. The staff-only ownership transfer / dispute (proof attached, audited, both listers notified neutrally) is the only way a listing's lister changes besides the 7h membership moves.
- Dropped: "a shared property's fields are read-only to listers".
- Lawyer list §29.6 items 34–35: the "authorised to list this property" clause and the ownership-dispute process; §20.1 makes them a pre-launch item for the transfer / dispute action.
- CLAUDE.md convention and `docs/architecture/modules.md` (listings / moderation ownership) updated.
