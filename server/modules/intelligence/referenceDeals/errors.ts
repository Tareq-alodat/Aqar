import type { ReferenceErrorCode } from "../../../../app/modules/intelligence/shared";

export class ReferenceDealsError extends Error {
  constructor(
    readonly code: ReferenceErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}
