import { appendFileSync, closeSync, openSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { CompanyError } from "../errors/codes.js";
import type { AuditRecord, AuditSink } from "./audit.js";

const DIAGNOSTIC_PREFIX = "ai-company-mcp: audit sink write failed:";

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

function companyError(message: string): CompanyError {
  return new CompanyError("COMPANY_006", message);
}

/**
 * FR-021 startup validation (P-9): rejects reserved device names, non-regular
 * files (directories, FIFOs), and missing parent directories - parent
 * directories are never created implicitly (spec Edge Case). This module is
 * the only fs consumer in src/ (FR-022 exemption), so the whole validation
 * lives here behind createJsonlFileSink.
 */
function validateTarget(path: string): void {
  if (
    process.platform === "win32" &&
    WIN32_RESERVED_DEVICE_NAMES.has(basename(path).toUpperCase())
  ) {
    throw companyError(
      `audit sink target is a reserved device name: ${path}`
    );
  }
  const stats = statSync(path, { throwIfNoEntry: false });
  if (stats && !stats.isFile()) {
    throw companyError(`audit sink target is not a regular file: ${path}`);
  }
  if (!stats) {
    const parentStats = statSync(dirname(path), { throwIfNoEntry: false });
    if (!parentStats || !parentStats.isDirectory()) {
      throw companyError(
        `audit sink parent directory does not exist: ${dirname(path)}`
      );
    }
  }
}

/**
 * FR-020 observable channel: a single stderr diagnostic line carrying the
 * record's trace_id. The no-op callback keeps stderr errors (EPIPE on a closed
 * host pipe) from surfacing as unhandled events; even emission failures are
 * swallowed so the persistence bypass never propagates.
 */
function emitDiagnostic(traceId: string, reason: unknown): void {
  try {
    const message = reason instanceof Error ? reason.message : String(reason);
    process.stderr.write(
      `${DIAGNOSTIC_PREFIX} trace_id=${traceId}: ${message}\n`,
      () => {}
    );
  } catch {
    // Degrade further: diagnostics must never affect the tool response.
  }
}

/**
 * JSONL file audit sink (FR-018): one LF-terminated JSON line per record,
 * append-only, UTF-8. Throws COMPANY_006 when the target fails startup
 * validation (fail-fast, FR-021); append() itself never throws (FR-020) - a
 * call-time write failure degrades to one stderr diagnostic line instead of
 * affecting the tool response.
 */
export function createJsonlFileSink(path: string): AuditSink {
  validateTarget(path);
  // Fail-fast probe: an append-mode open succeeds for an existing or creatable
  // writable target and fails for unwritable ones. Every failure mode maps to
  // the stable COMPANY_006 code (FR-021), never a bare fs error.
  let fd: number;
  try {
    fd = openSync(path, "a");
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    throw companyError(`audit sink target is not writable: ${path} (${message})`);
  }
  closeSync(fd);
  return {
    append(record: AuditRecord): void {
      try {
        // Single guard over the whole persistence bypass: serialization and
        // the file append.
        const line = JSON.stringify(record);
        appendFileSync(path, `${line}\n`, "utf8");
      } catch (reason) {
        emitDiagnostic(record.trace_id, reason);
      }
    }
  };
}
