import type { Role } from "./constants";

/** What pages may know about the signed-in user (root loader data is serialized into the HTML). */
export interface ClientUser {
  id: number;
  name: string;
  role: Role;
}
