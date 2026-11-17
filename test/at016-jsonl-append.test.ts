import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handleRequest } from "../src/core/handlers.js";
import { makeTestConfig, META, rpc } from "./helpers.js";

// Red-first via computed-specifier dynamic import: the sink module does not
// exist yet, so the failure stays local to this file.
const sinkModuleUrl = new URL(
  "../src/audit/sink-jsonl.js",
  import.meta.url
).href;

interface JsonlSink {
  append: (record: unknown) => void;
}

interface AuditShape {
  trace_id: string;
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

test("AT-016: repeated audits append one line each and never rewrite existing content", async () => {
  const { createJsonlFileSink } = (await import(sinkModuleUrl)) as {
    createJsonlFileSink: (path: string) => JsonlSink;
  };
  const dir = mkdtempSync(join(tmpdir(), "at016-"));
  const target = join(dir, "audit.jsonl");
  const seed = "pre-existing content kept verbatim\n";
  writeFileSync(target, seed, "utf8");
  const config = Object.assign(makeTestConfig({ readOnly: false }), {
    auditSink: createJsonlFileSink(target)
  });
  const first = executeApproved(config, "first approved change");
  const second = executeApproved(config, "second approved change");
  const raw = readFileSync(target, "utf8");
  assert.ok(raw.startsWith(seed), "pre-existing content is untouched");
  const lines = raw.split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 3, "seed line plus exactly two appended records");
  const parsed = lines.slice(1).map((line) => JSON.parse(line) as AuditShape);
  assert.equal(parsed[0]["trace_id"], first.trace_id);
  assert.equal(parsed[1]["trace_id"], second.trace_id);
});
