import { type RouteConfig, index, route } from "@react-router/dev/routes";

/** The UI kit pages exist outside production builds only (`npm run check:client` fails if one is in a production build). */
const DEV_ROUTES =
  process.env.NODE_ENV === "production" ? [] : [route("dev/ui", "kernel/routes/dev-ui.tsx"), route("dev/listing-ui", "modules/listings/routes/dev-listing-ui.tsx")];

export default [
  index("modules/content/routes/home.tsx"),
  route("theme", "kernel/routes/theme.ts"),
  route("logout", "modules/identity/routes/logout.ts"),
  route(":lang", "routes/lang.tsx", [
    index("modules/content/routes/lang-home.tsx"),
    route("login", "modules/identity/routes/login.tsx"),
    route("register", "modules/identity/routes/register.tsx"),
    ...DEV_ROUTES,
    route("property/:idSlug", "modules/listings/routes/listing.tsx"),
    route("listings/new", "modules/listings/routes/listing-new.tsx"),
    route("listings/:id/edit", "modules/listings/routes/listing-edit.tsx"),
    route("terms/commission", "modules/content/routes/terms-commission.tsx"),
    route("how-we-order", "modules/content/routes/how-we-order.tsx"),
    route("account/password", "modules/identity/routes/account-password.tsx"),
    route("account/notifications", "kernel/routes/account-notifications.tsx"),
    route("account/agent-application", "modules/organizations/routes/account-agent.tsx"),
    route("account/price-proposals/:id", "modules/moderation/routes/account-price-proposal.tsx"),
    route("backoffice", "routes/backoffice.tsx", [
      index("routes/backoffice-home.tsx"),
      route("listings", "modules/moderation/routes/backoffice-listings.tsx"),
      route("listings/:id", "modules/moderation/routes/backoffice-listing.tsx"),
      route("listings/:id/edit", "modules/moderation/routes/backoffice-listing-edit.tsx"),
      route("reports", "modules/listings/routes/backoffice-reports.tsx"),
      route("agents", "modules/organizations/routes/backoffice-agents.tsx"),
      route("agents/:id", "modules/organizations/routes/backoffice-agent.tsx"),
      route("official-stats", "modules/intelligence/routes/backoffice-official-stats.tsx"),
      route("reference-deals", "modules/intelligence/routes/backoffice-reference-deals.tsx"),
      route("reference-deals/form.docx", "modules/intelligence/routes/backoffice-reference-form.ts"),
      route("reference-deals/template.xlsx", "modules/intelligence/routes/backoffice-reference-template.ts"),
      route("reference-deals/:id", "modules/intelligence/routes/backoffice-reference-batch.tsx"),
      route("availability", "modules/moderation/routes/backoffice-availability.tsx"),
      route("supervisors", "modules/moderation/routes/backoffice-supervisors.tsx"),
      route("supervisors/new", "modules/moderation/routes/backoffice-supervisor-new.tsx"),
      route("supervisors/:id", "modules/moderation/routes/backoffice-supervisor.tsx"),
      route("settings", "modules/moderation/routes/backoffice-settings.tsx"),
      // Administration (milestone 7g, SPEC §2.1, §9).
      route("analytics", "modules/moderation/routes/backoffice-analytics.tsx"),
      route("users", "modules/identity/routes/backoffice-users.tsx"),
      route("users/:id", "modules/identity/routes/backoffice-user.tsx"),
      route("audit", "kernel/routes/backoffice-audit.tsx"),
      route("countries", "kernel/routes/backoffice-countries.tsx"),
      route("countries/:code", "kernel/routes/backoffice-country.tsx"),
      route("address-fields/:code?", "modules/geo/routes/backoffice-address-fields.tsx"),
      route("boundaries/:code?", "modules/geo/routes/backoffice-boundaries.tsx"),
      route("contact-numbers/:code?", "modules/listings/routes/backoffice-contact-numbers.tsx"),
    ]),
    route(":country/map", "modules/search/routes/map.tsx"),
  ]),
  route("*", "kernel/routes/not-found.tsx"),
] satisfies RouteConfig;
