/**
 * Which environment the app runs in (SPEC §0, §20): `development`, `staging` or `production`.
 *
 * `NODE_ENV` says how the code was built and runs (staging runs the production build with
 * NODE_ENV=production); `APP_ENV` says what the deployment is. Every production guard (launch
 * checks, refusing the dev quick login, refusing to seed) keys on the resolved APP_ENV. When
 * APP_ENV is not set, NODE_ENV=production means production — never staging by accident.
 *
 * No imports: the seed and the dev cleanup use it before anything else is loaded.
 */
export const APP_ENVS = ["development", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export function resolveAppEnv(nodeEnv: string | undefined, appEnv: string | undefined): AppEnv {
  if (appEnv === "development" || appEnv === "staging" || appEnv === "production") return appEnv;
  if (appEnv) throw new Error(`APP_ENV must be one of ${APP_ENVS.join(", ")}`);
  return nodeEnv === "production" ? "production" : "development";
}

/** The current process's APP_ENV (from process.env). */
export function currentAppEnv(): AppEnv {
  return resolveAppEnv(process.env.NODE_ENV, process.env.APP_ENV || undefined);
}
