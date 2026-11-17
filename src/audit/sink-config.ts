import { CompanyError } from "../errors/codes.js";
import type { AuditSink } from "./audit.js";
import { createJsonlFileSink } from "./sink-jsonl.js";

export const AUDIT_SINK_ENV = "AICOMPANY_AUDIT_SINK";
export const AUDIT_PATH_ENV = "AICOMPANY_AUDIT_PATH";

/**
 * FR-021: assembles the optional audit sink from the environment (P-9). No
 * variables means disabled (FR-017). An unknown sink value or a missing
 * target path throws COMPANY_006 so startup fails fast before the serve loop
 * begins. This module performs no filesystem access itself - all target
 * validation lives in the single exempted implementation (FR-022).
 */
export function createAuditSinkFromEnv(
  env: NodeJS.ProcessEnv = process.env
): AuditSink | undefined {
  const sinkValue = env[AUDIT_SINK_ENV];
  if (sinkValue === undefined || sinkValue.trim() === "") {
    return undefined;
  }
  if (sinkValue !== "jsonl") {
    throw new CompanyError(
      "COMPANY_006",
      `unknown ${AUDIT_SINK_ENV} value: ${sinkValue} (supported values: jsonl)`
    );
  }
  const target = env[AUDIT_PATH_ENV];
  if (target === undefined || target.trim() === "") {
    throw new CompanyError(
      "COMPANY_006",
      `${AUDIT_PATH_ENV} is required when ${AUDIT_SINK_ENV}=jsonl`
    );
  }
  // CompanyError (COMPANY_006) from target validation propagates unchanged.
  return createJsonlFileSink(target);
}
