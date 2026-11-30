import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("theme", "routes/theme.ts"),
  route("logout", "routes/logout.ts"),
  route(":lang", "routes/lang.tsx", [
    index("routes/lang-home.tsx"),
    route("login", "routes/login.tsx"),
    route("register", "routes/register.tsx"),
    route("property/:idSlug", "routes/listing.tsx"),
    route("listings/new", "routes/listing-new.tsx"),
    route("listings/:id/edit", "routes/listing-edit.tsx"),
    route("terms/commission", "routes/terms-commission.tsx"),
    route("account/password", "routes/account-password.tsx"),
    route("account/notifications", "routes/account-notifications.tsx"),
    route("account/agent-application", "routes/account-agent.tsx"),
    route("backoffice", "routes/backoffice.tsx", [
      index("routes/backoffice-home.tsx"),
      route("listings", "routes/backoffice-listings.tsx"),
      route("listings/:id", "routes/backoffice-listing.tsx"),
      route("agents", "routes/backoffice-agents.tsx"),
      route("agents/:id", "routes/backoffice-agent.tsx"),
      route("availability", "routes/backoffice-availability.tsx"),
      route("supervisors", "routes/backoffice-supervisors.tsx"),
      route("supervisors/new", "routes/backoffice-supervisor-new.tsx"),
      route("supervisors/:id", "routes/backoffice-supervisor.tsx"),
    ]),
    route(":country/map", "routes/map.tsx"),
  ]),
  route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
