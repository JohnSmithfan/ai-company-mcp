import { appendFileSync, closeSync, openSync } from "node:fs";
import type { AuditRecord, AuditSink } from "./audit.js";

const DIAGNOSTIC_PREFIX = "ai-company-mcp: audit sink write failed:";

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
 * append-only, UTF-8. The startup probe verifies the target is writable and
 * throws (fail-fast, FR-021); append() itself never throws (FR-020) - a call-
 * time write failure degrades to one stderr diagnostic line instead of
 * affecting the tool response.
 */
export function createJsonlFileSink(path: string): AuditSink {
  // Fail-fast startup probe: an append-mode open succeeds for an existing or
  // creatable regular file and fails for directories or unwritable targets.
  const fd = openSync(path, "a");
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
