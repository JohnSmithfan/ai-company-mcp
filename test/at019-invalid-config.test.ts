import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdtempSync, openSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { handleRequest } from "../src/core/handlers.js";
import { ERROR_CODES } from "../src/errors/codes.js";
import { makeTestConfig, META, rpc } from "./helpers.js";

const distMain = fileURLToPath(
  new URL("../../dist/src/main.js", import.meta.url)
);

function runServer(env: Record<string, string>): {
  status: number;
  stderr: string;
} {
  const result = spawnSync(process.execPath, [distMain], {
    input: "",
    encoding: "utf8",
    env: { ...process.env, ...env }
  });
  return { status: result.status ?? -1, stderr: result.stderr ?? "" };
}

function assertStartupFailure(
  label: string,
  env: Record<string, string>
): void {
  assert.ok(
    existsSync(distMain),
    "dist/src/main.js missing - run npm run build first"
  );
  const { status, stderr } = runServer(env);
  assert.notEqual(
    status,
    0,
    `${label}: server must fail startup with a nonzero exit code`
  );
  assert.ok(
    stderr.includes("COMPANY_006"),
    `${label}: stderr must contain COMPANY_006, got: ${JSON.stringify(stderr)}`
  );
}

test("AT-019: COMPANY_006 is registered in the error-code contract", () => {
  assert.ok(
    "COMPANY_006" in ERROR_CODES,
    "ERROR_CODES must include COMPANY_006"
  );
  assert.equal(ERROR_CODES["COMPANY_006"].name, "AuditSinkUnavailable");
  assert.equal(ERROR_CODES["COMPANY_006"].jsonrpc, -32005);
  const response = handleRequest(
    rpc(1, "resources/read", { _meta: META, uri: "company://error-codes" }),
    makeTestConfig()
  )!;
  const payload = JSON.parse(
    (response.result as { contents: { text: string }[] }).contents[0].text
  ) as { codes: { code: string }[] };
  assert.ok(
    payload.codes.some((entry) => entry.code === "COMPANY_006"),
    "company://error-codes must document COMPANY_006"
  );
});

test("AT-019: unknown sink value fails startup", () => {
  assertStartupFailure("unknown sink value", { AICOMPANY_AUDIT_SINK: "file" });
});

test("AT-019: jsonl sink without a target path fails startup", () => {
  assertStartupFailure("missing AICOMPANY_AUDIT_PATH", {
    AICOMPANY_AUDIT_SINK: "jsonl"
  });
});

test("AT-019: directory target fails startup", () => {
  const dir = mkdtempSync(join(tmpdir(), "at019-dir-"));
  assertStartupFailure("directory target", {
    AICOMPANY_AUDIT_SINK: "jsonl",
    AICOMPANY_AUDIT_PATH: dir
  });
});

test("AT-019: missing parent directory fails startup", () => {
  const dir = mkdtempSync(join(tmpdir(), "at019-parent-"));
  assertStartupFailure("missing parent directory", {
    AICOMPANY_AUDIT_SINK: "jsonl",
    AICOMPANY_AUDIT_PATH: join(dir, "nope", "audit.jsonl")
  });
});

test("AT-019: unwritable target fails startup", () => {
  const dir = mkdtempSync(join(tmpdir(), "at019-readonly-"));
  const file = join(dir, "audit.jsonl");
  writeFileSync(file, "", "utf8");
  chmodSync(file, 0o444);
  try {
    // Environments that ignore the read-only attribute (e.g. running as root)
    // cannot exercise this class; degrade explicitly instead of failing.
    let writableAnyway = false;
    try {
      const fd = openSync(file, "a");
      closeSync(fd);
      writableAnyway = true;
    } catch {
      // read-only attribute is effective: the class is exercisable
    }
    if (writableAnyway) {
      assert.ok(true, "environment ignores read-only attribute; case skipped");
      return;
    }
    assertStartupFailure("unwritable target", {
      AICOMPANY_AUDIT_SINK: "jsonl",
      AICOMPANY_AUDIT_PATH: file
    });
  } finally {
    chmodSync(file, 0o666);
  }
});

if (process.platform === "win32") {
  test("AT-019: reserved device target (NUL) fails startup", () => {
    assertStartupFailure("reserved device target", {
      AICOMPANY_AUDIT_SINK: "jsonl",
      AICOMPANY_AUDIT_PATH: "NUL"
    });
  });
} else {
  test("AT-019: non-regular-file target (FIFO) fails startup", () => {
    const dir = mkdtempSync(join(tmpdir(), "at019-fifo-"));
    const fifo = join(dir, "audit.fifo");
    const mkfifo = spawnSync("mkfifo", [fifo]);
    if (mkfifo.status !== 0) {
      assert.ok(true, "mkfifo unavailable in this environment; case skipped");
      return;
    }
    assertStartupFailure("FIFO target", {
      AICOMPANY_AUDIT_SINK: "jsonl",
      AICOMPANY_AUDIT_PATH: fifo
    });
  });
}
