import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handleRequest } from "../src/core/handlers.js";
import { createJsonlFileSink } from "../src/audit/sink-jsonl.js";
import { maskPii } from "../src/pii/mask.js";
import { makeTestConfig, META, rpc } from "./helpers.js";

interface AuditShape {
  masked_input_digest: string;
}

const ACTION_WITH_PII =
  "deploy the pricing page, emergency contact alice@example.com or 13800138000";

test("AT-017: persisted line carries only the masked digest, never raw PII", () => {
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
  const persistedLines = line.split("\n").filter((l) => l !== "");
  assert.equal(
    persistedLines.length,
    1,
    "exactly one line persisted for one audit record"
  );
  const persisted = persistedLines[0];
  assert.match(
    (JSON.parse(persisted) as AuditShape)["masked_input_digest"],
    /^[0-9a-f]{8}$/
  );
  assert.equal(
    (JSON.parse(persisted) as AuditShape)["masked_input_digest"],
    audit.masked_input_digest
  );
  // FR-019: the digest is computed over the masked input, so neither the raw
  // PII nor its masked form appears in the persisted line.
  assert.ok(!persisted.includes("alice@example.com"), "no raw email on disk");
  assert.ok(!persisted.includes("13800138000"), "no raw phone on disk");
  assert.ok(
    !persisted.includes("[MASKED_EMAIL]"),
    "no masked email token on disk"
  );
  assert.ok(
    !persisted.includes("[MASKED_PHONE]"),
    "no masked phone token on disk"
  );
  assert.ok(
    !persisted.includes(maskPii(ACTION_WITH_PII)),
    "no masked input text on disk"
  );
});
