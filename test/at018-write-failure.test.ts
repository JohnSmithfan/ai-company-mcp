import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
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

interface ResultShape {
  executed: boolean;
  audit: AuditShape;
}

/** Captures stderr writes without letting them reach the terminal. */
function captureStderr(): { lines: () => string[]; restore: () => void } {
  const chunks: string[] = [];
  const stderrAny = process.stderr as unknown as {
    write: (...args: unknown[]) => boolean;
  };
  const original = stderrAny.write;
  stderrAny.write = (...args: unknown[]) => {
    chunks.push(String(args[0]));
    const callback = args.find((arg) => typeof arg === "function");
    if (typeof callback === "function") {
      (callback as () => void)();
    }
    return true;
  };
  return {
    lines: () => chunks.join("").split("\n").filter((line) => line !== ""),
    restore: () => {
      stderrAny.write = original;
    }
  };
}

function executeApproved(
  config: ReturnType<typeof makeTestConfig>,
  action: string
): ResultShape {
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
  return (response.result as { structuredContent: ResultShape })
    .structuredContent;
}

test("AT-018: write failure at call time degrades without changing the response and emits one trace_id diagnostic", async () => {
  const { createJsonlFileSink } = (await import(sinkModuleUrl)) as {
    createJsonlFileSink: (path: string) => JsonlSink;
  };
  const dir = mkdtempSync(join(tmpdir(), "at018-"));
  const target = join(dir, "audit.jsonl");
  writeFileSync(target, "", "utf8");
  const sink = createJsonlFileSink(target);
  // FR-020 call-time failure: the target was writable at startup but becomes
  // a directory afterwards, so every append fails.
  rmSync(target);
  mkdirSync(target);

  const captured = captureStderr();
  let degraded: ResultShape;
  try {
    const withSink = Object.assign(makeTestConfig({ readOnly: false }), {
      auditSink: sink
    });
    degraded = executeApproved(withSink, "approved change under sink failure");
  } finally {
    captured.restore();
  }

  const plain = executeApproved(
    makeTestConfig({ readOnly: false }),
    "approved change without sink"
  );
  assert.deepEqual(
    Object.keys(degraded).sort(),
    Object.keys(plain).sort(),
    "response field set identical to the sink-disabled case"
  );
  assert.equal(degraded.executed, true);
  assert.match(degraded.audit.trace_id, /^AICM-/);

  // FR-020 observable channel: a single stderr diagnostic line carrying the
  // trace_id. This is the red pin: the T-03 sink has no diagnostic emission.
  const diagnosticLines = captured.lines().filter((line) =>
    line.includes(degraded.audit.trace_id)
  );
  assert.equal(
    diagnosticLines.length,
    1,
    `expected exactly one stderr diagnostic line with the trace_id, got: ${JSON.stringify(
      captured.lines()
    )}`
  );
});
