import { statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { CompanyError } from "../errors/codes.js";
import type { AuditSink } from "./audit.js";
import { createJsonlFileSink } from "./sink-jsonl.js";

export const AUDIT_SINK_ENV = "AICOMPANY_AUDIT_SINK";
export const AUDIT_PATH_ENV = "AICOMPANY_AUDIT_PATH";

/**
 * Windows reserved device names (plan R7): statSync reports them as regular
 * files and an append-mode open silently discards data, which would drop
 * audit lines. The check applies only on win32; on POSIX these are ordinary
 * file names.
 */
const WIN32_RESERVED_DEVICE_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`)
]);

function isReservedDeviceName(target: string): boolean {
  if (process.platform !== "win32") {
    return false;
  }
  const name = basename(target);
  const stem = name.replace(/\.[^.]*$/, "");
  return (
    WIN32_RESERVED_DEVICE_NAMES.has(name.toUpperCase()) ||
    WIN32_RESERVED_DEVICE_NAMES.has(stem.toUpperCase())
  );
}

/**
 * FR-021: assembles the optional audit sink from the environment (P-9). No
 * variables means disabled (FR-017). Any invalid configuration - unknown sink
 * value, missing target path, non-regular-file target (directories, Windows
 * reserved device names, POSIX FIFOs), missing parent directory, or an
 * unwritable target - throws COMPANY_006 so startup fails fast before the
 * serve loop begins. Missing parent directories are never created implicitly
 * (spec Edge Case).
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
  try {
    if (isReservedDeviceName(target)) {
      throw new CompanyError(
        "COMPANY_006",
        `audit sink target is a reserved device name: ${target}`
      );
    }
    const stats = statSync(target, { throwIfNoEntry: false });
    if (stats && !stats.isFile()) {
      throw new CompanyError(
        "COMPANY_006",
        `audit sink target is not a regular file: ${target}`
      );
    }
    if (!stats) {
      const parentStats = statSync(dirname(target), {
        throwIfNoEntry: false
      });
      if (!parentStats || !parentStats.isDirectory()) {
        throw new CompanyError(
          "COMPANY_006",
          `audit sink parent directory does not exist: ${dirname(target)}`
        );
      }
    }
    return createJsonlFileSink(target);
  } catch (reason) {
    if (reason instanceof CompanyError) {
      throw reason;
    }
    const message = reason instanceof Error ? reason.message : String(reason);
    throw new CompanyError(
      "COMPANY_006",
      `audit sink target is unavailable: ${target} (${message})`
    );
  }
}
