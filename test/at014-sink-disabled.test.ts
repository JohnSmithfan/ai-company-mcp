import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { handleRequest } from "../src/core/handlers.js";
import { createDefaultConfig } from "../src/transport/stdio.js";
import { installSandbox } from "./sandbox.js";
import { makeTestConfig, META, rpc } from "./helpers.js";

// The snapshot directory must be created before the sandbox patches fs write
// methods (mkdtempSync is one of the blocked calls afterwards).
const snapshotDir = mkdtempSync(join(tmpdir(), "at014-"));
installSandbox();

function executeApproved(): unknown {
  const config = makeTestConfig({ readOnly: false });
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
      arguments: { action: "rotate the staging database credentials" }
    }),
    config
  )!;
  assert.ok(response.error === undefined, JSON.stringify(response.error));
  return response.result;
}

test("AT-014: default config explicitly carries auditSink as undefined (FR-017 wiring point)", () => {
  const config = createDefaultConfig() as unknown as Record<string, unknown>;
  assert.ok(
    Object.hasOwn(config, "auditSink"),
    "ServerConfig must carry an explicit auditSink key; absence means the sink wiring point does not exist yet"
  );
  assert.equal(config["auditSink"], undefined);
});

test("AT-014: default path returns the in-memory AuditRecord and writes zero host files", () => {
  const before = readdirSync(snapshotDir);
  const result = executeApproved() as {
    structuredContent: { executed: boolean; audit: Record<string, unknown> };
  };
  assert.equal(result.structuredContent.executed, true);
  assert.match(String(result.structuredContent.audit["trace_id"]), /^AICM-/);
  assert.deepEqual(readdirSync(snapshotDir), before);
});
