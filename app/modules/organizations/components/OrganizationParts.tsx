import type { TFunction } from "~/kernel";
import { ORGANIZATION_ERROR_CODES } from "../schemas/members";

/** An organization-members error code as text (`organizations.errors.<code>`; unknown codes → invalid input). */
export function organizationErrorText(t: TFunction, code: string | undefined): string | undefined {
  if (!code) return undefined;
  return t(`organizations.errors.${(ORGANIZATION_ERROR_CODES as readonly string[]).includes(code) ? code : "invalid_input"}`);
}
