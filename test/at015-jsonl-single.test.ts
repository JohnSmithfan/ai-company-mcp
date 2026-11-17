import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handleRequest } from "../src/core/handlers.js";
import { makeTestConfig, META, rpc } from "./helpers.js";

// Red-first: the JSONL sink module does not exist yet. A computed specifier
// keeps the failure local to this file instead of breaking the whole build.
const sinkModuleUrl = new URL(
  "../src/audit/sink-jsonl.js",
  import.meta.url
).href;

interface JsonlSink {
  append: (record: unknown) => void;
}

interface AuditShape {
  trace_id: string;
  timestamp: string;
  actor: string;
  action: string;
  aigc: { label: string; watermark: string };
  masked_input_digest: string;
}

function executeApproved(
  config: ReturnType<typeof makeTestConfig>,
  action: string
): AuditShape {
  const issued = handleRequest(
    rpc(1, "elicitation/create", {
      _meta: META,
      tool: "company_execute_decision"
    }),
    config
  )!;
  const token = (issued.result as { token: string }).token;
  const response = handleRequest(
    rpc(2, "tools/call", {
      _meta: { ...META, approvalToken: token },
      name: "company_execute_decision",
      arguments: { action }
    }),
    config
  )!;
  assert.ok(response.error === undefined, JSON.stringify(response.error));
  return (response.result as { structuredContent: { audit: AuditShape } })
    .structuredContent.audit;
}

test("AT-015: one approved execution appends exactly one JSONL line equal to the response audit record", async () => {
  const { createJsonlFileSink } = (await import(sinkModuleUrl)) as {
    createJsonlFileSink: (path: string) => JsonlSink;
  };
  const dir = mkdtempSync(join(tmpdir(), "at015-"));
  const target = join(dir, "audit.jsonl");
  writeFileSync(target, "", "utf8");
  const config = Object.assign(makeTestConfig({ readOnly: false }), {
    auditSink: createJsonlFileSink(target)
  });
  const audit = executeApproved(
    config,
    "rotate the staging database credentials"
  );
  const raw = readFileSync(target, "utf8");
  assert.ok(raw.endsWith("\n"), "each record is one LF-terminated line");
  const lines = raw.split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 1, "exactly one line for one audit record");
  assert.deepEqual(JSON.parse(lines[0]), audit);
});
