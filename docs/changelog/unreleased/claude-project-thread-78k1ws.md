## Back office — overview figures link to their lists (2026-12-13)

SPEC §9. Staff can click through from a count to the list behind it.

- **Overview** (`app/routes/backoffice-home.tsx`): every figure is now a link (the whole card, with a hover and focus state) to its list: pending assigned to me → `listings?queue=mine`, open assigned to me → `listings?queue=mine&status=open`, agent registrations → `agents?queue=mine|all|unassigned`, and for the super_admin all pending → `listings?queue=all`, the unassigned queue → `listings?queue=unassigned`, active supervisors → `supervisors`.
- **My open listings** (new): `/:lang/backoffice/listings?queue=mine&status=open` and `GET /api/v1/backoffice/listings?queue=mine&status=open` list every listing assigned to me in `OPEN_LISTING_STATUSES` (pending, returned, published, reserved), newest-updated first. Each row shows its status badge with the thumbnail, title, price, type and area; the queue-only parts (waiting time, overdue, resubmitted, review flags, bulk approve) are left out.
- `queueQuerySchema` / `listQueue` take an optional `status`: `pending` (default, unchanged behaviour) or `open`. `status=open` is a personal workload view, so it needs `queue=mine` and no supervisor filter; anything else answers 400. Queue items now also carry `status` and `updatedAt`.
