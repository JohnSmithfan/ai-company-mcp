import assert from "node:assert/strict";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { scanSrc } from "../src/sandbox/scan.js";

const srcRoot = fileURLToPath(new URL("../../src/", import.meta.url));

test("AT-020: static scan reports exactly one exempted implementation file", () => {
  const result = scanSrc(srcRoot);
  const exempted = (result as { exempted?: string[] }).exempted;
  assert.deepEqual(
    exempted,
    ["audit/sink-jsonl.ts"],
    "the sandbox amendment (FR-022) must exempt exactly the single JSONL sink implementation"
  );
});

test("AT-020: copied src tree scans clean before injection", () => {
  const copyRoot = mkdtempSync(join(tmpdir(), "at020-clean-"));
  try {
    cpSync(srcRoot, join(copyRoot, "src"), { recursive: true });
    const result = scanSrc(join(copyRoot, "src"));
    assert.equal(
      result.violations.length,
      0,
      JSON.stringify(result.violations)
    );
  } finally {
    rmSync(copyRoot, { recursive: true, force: true });
  }
});

test("AT-020: defect injection into a copied src tree is detected (reverse verification)", () => {
  const copyRoot = mkdtempSync(join(tmpdir(), "at020-inject-"));
  try {
    cpSync(srcRoot, join(copyRoot, "src"), { recursive: true });
    const victim = join(copyRoot, "src", "routing", "route.ts");
    appendFileSync(
      victim,
      '\nimport { writeFileSync } from "node:fs";\n',
      "utf8"
    );
    const result = scanSrc(join(copyRoot, "src"));
    assert.ok(
      result.violations.length > 0,
      "an injected fs import outside the exemption must FAIL the scan"
    );
    assert.match(
      JSON.stringify(result.violations),
      /node:fs/
    );
  } finally {
    rmSync(copyRoot, { recursive: true, force: true });
  }
});
