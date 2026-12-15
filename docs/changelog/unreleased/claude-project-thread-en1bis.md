## Milestone 7h — organizations with a flat membership (2026-12-13)

- **SPEC §3.1 rewritten** for the flat model Tariq approved on 2026-12-13. Members have no roles: no owner, org admin, assistant, invitation or ownership transfer. Every member can manage the organization's listings, see its commission, renew its licence and manage its subscription. The §0, §3, §9, §11, §18, §19.4, §38.3 and lister-statistics lines that named roles or invitations are updated to match.
- **Migration `20261218000100_organizations`:** `companies` becomes `organizations`, keeping the same ids, licence columns, indexes and trigger. Kind `individual` becomes `office`, and the kinds are now `company | office | broker`. A new `organization_members` table has no role column and allows one active membership per user. Each agent with a company becomes a member of it, dated by their approval and credited to the reviewer who approved them. Agent listings get `properties.organization_id`. `agent_applications.company_id` becomes `organization_id`, and `users.company_id` is dropped. The rollback restores everything.
- **Staff-only membership** (`membershipService.addMember` / `removeMember`):
  - Who can act: the super_admin, or a supervisor whose scope holds the organization's office area. Out of scope is a 404, and listers are refused.
  - Adding: the account must be an active owner or agent with no other membership. It becomes an agent and is signed out once. A broker's organization has one member. The seat check (`org_seats`) is in place, with no limit until 9c.
  - Removing: needs a reason. The member's listings move to the member the remover picks. When the last member is removed, the organization keeps its listings and licence, and the next member added takes the listings over. The removed member goes back to owner and loses access at once.
  - Both actions are audited (`org_member_added`, `org_member_removed`, `org_listings_reassigned`) and recorded in `status_history` (entity `organization_member`). The user gets an in-app notification.
- **Two entry points share one function.** The new back-office screen **Organization members** (`/:lang/backoffice/organizations`, API `/api/v1/backoffice/organizations…`) lets staff find an organization, see its members and former members, add a member from a user search, and remove one with a reason and a new holder for the listings. Approving an agent registration (a new organization, or linking the applicant to the existing one with the same licence) calls the same `addMember`. The reviewer's right comes from the review, so the organization's office area doesn't need to be in their scope.
- **Account "Organization" page** (`/:lang/account/organization`, API `/api/v1/my/organization`): read-only, showing member names and joining dates (never emails or phones) and the licence. It is linked from the office section of the registration page.
- **Listings follow the organization:**
  - A member's drafts belong to the organization from the start, and an agent's submitted draft gets their organization.
  - Every active member can open, edit, submit and answer price proposals on the organization's listings.
  - The public card and the review screen read the organization from the listing.
  - The licence checks (submit block, risk flag, approval confirmation) use the listing's organization.
  - Licence reminders go to every active member.
- **Architecture:**
  - `organizations` and `organization_members` are owned by organizations.
  - Listings moves the listings when members change, through two new required domain events (`organization.member_added` / `organization.member_removed`).
  - Role changes go through the kernel's `UserDirectory` port, which identity implements.
  - The `companies` reads in listings and moderation are gone, so the allow-list shrank (table-ownership 152 → 150).
- `SessionUser.companyId` was removed, along with the `companyId` field of `/api/v1/auth/me`. Nothing read it.

### Known gaps
- There's no feature flag. SPEC §18 says 7h is administration and the data model; CLAUDE.md asks for a flag on every new feature, and this PR follows §18.
- Notifications about a listing still go to its holder only, not to every member (decided 2026-12-13).
- The subscription and seats part of the Organization page waits for 9c.
- **Migration `20261218000200_partner_offices_organization`:** 12a's `partner_offices.company_id` becomes `organization_id`, with its foreign key and the one-office-per-organization index renamed (rollback restores them). The reference-deals office API and back-office form follow: `organizationId`, the `organizations` list of linkable offices, and the errors `organization_unknown` / `organization_taken`.
