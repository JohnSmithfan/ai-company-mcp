import { appendFileSync, closeSync, openSync } from "node:fs";
import type { AuditRecord, AuditSink } from "./audit.js";

/**
 * JSONL file audit sink (FR-018): one LF-terminated JSON line per record,
 * append-only, UTF-8. The startup probe verifies the target is writable and
 * throws (fail-fast, FR-021); append() itself never throws (FR-020) - a call-
 * time write failure is swallowed so the tool response stays byte-compatible
 * with the sink-disabled case.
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
        // the file append. (Diagnostic emission lands with AT-018.)
        appendFileSync(path, `${JSON.stringify(record)}\n`, "utf8");
      } catch {
        // Degrade: persistence is a bypass; the response is unaffected.
      }
    }
  };
}
