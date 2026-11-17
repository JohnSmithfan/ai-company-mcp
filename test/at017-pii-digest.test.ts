import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handleRequest } from "../src/core/handlers.js";
import { maskPii } from "../src/pii/mask.js";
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
  masked_input_digest: string;
}

const ACTION_WITH_PII =
  "deploy the pricing page, emergency contact alice@example.com or 13800138000";

test("AT-017: persisted line carries only the masked digest, never raw PII", async () => {
  const { createJsonlFileSink } = (await import(sinkModuleUrl)) as {
    createJsonlFileSink: (path: string) => JsonlSink;
  };
  const dir = mkdtempSync(join(tmpdir(), "at017-"));
  const target = join(dir, "audit.jsonl");
  writeFileSync(target, "", "utf8");
  const config = Object.assign(makeTestConfig({ readOnly: false }), {
    auditSink: createJsonlFileSink(target)
  });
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
      arguments: { action: ACTION_WITH_PII }
    }),
    config
  )!;
  assert.ok(response.error === undefined, JSON.stringify(response.error));
  const audit = (response.result as { structuredContent: { audit: AuditShape } })
    .structuredContent.audit;

  const line = readFileSync(target, "utf8");
  assert.ok(line.trim().length > 0, "the audit record was persisted");
  assert.match(
    (JSON.parse(line) as AuditShape)["masked_input_digest"],
    /^[0-9a-f]{8}$/
  );
  assert.equal(
    (JSON.parse(line) as AuditShape)["masked_input_digest"],
    audit.masked_input_digest
  );
  // FR-019: the digest is computed over the masked input, so neither the raw
  // PII nor its masked form appears in the persisted line.
  assert.ok(!line.includes("alice@example.com"), "no raw email on disk");
  assert.ok(!line.includes("13800138000"), "no raw phone on disk");
  assert.ok(!line.includes("[MASKED_EMAIL]"), "no masked email token on disk");
  assert.ok(!line.includes("[MASKED_PHONE]"), "no masked phone token on disk");
  assert.ok(
    !line.includes(maskPii(ACTION_WITH_PII)),
    "no masked input text on disk"
  );
});
