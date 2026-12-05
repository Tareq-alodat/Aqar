import { useRootData } from "../rootData";
import type { ClientUser } from "../shared/session";

/** The signed-in user ({ id, name, role }) or null. Comes from the root loader. */
export function useAuth(): ClientUser | null {
  const data = useRootData();
  return data?.user ?? null;
}
