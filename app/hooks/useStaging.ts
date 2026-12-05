import { useRouteLoaderData } from "react-router";
import type { loader as rootLoader } from "~/root";

/** True on the staging deployment (APP_ENV=staging): demo banner, demo phones only, calls disabled. From the root loader. */
export function useStaging(): boolean {
  const data = useRouteLoaderData<typeof rootLoader>("root");
  return data?.staging ?? false;
}
