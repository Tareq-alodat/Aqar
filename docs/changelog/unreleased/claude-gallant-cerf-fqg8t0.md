## Fix — commission clause per listing type; notification link regression test (2026-12-19)

- The review step's commission sentence now shows only the clause of the listing's own type (`app/modules/listings/commissionClause.ts`): sale → final sale price, rent → annual rent, exchange → "no commission at this stage". Replaces the combined `wizard.review.commissionRate` (ar and en).
- Regression tests: the page test now follows the rendered "edit and resubmit" link as the owner (200, never `/backoffice`) and checks the wizard shows only the sale clause for a sale; lister-facing notification kinds (`listing_returned` and others) never link to `/backoffice`, and returned listings open `/:lang/listings/:id/edit?step=review`.

### Known gaps
- The reported backoffice link for `listing_returned` does not reproduce at HEAD (the link was already the owner route since 2026-12-07); staging may be on an older build.
