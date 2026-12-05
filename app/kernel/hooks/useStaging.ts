import { useRootData } from "../rootData";

/** True on the staging deployment (APP_ENV=staging): demo banner, demo phones only, calls disabled. From the root loader. */
export function useStaging(): boolean {
  const data = useRootData();
  return data?.staging ?? false;
}
