import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CompanyError } from "./errors/codes.js";
import { createDefaultConfig, processLine } from "./transport/stdio.js";
import { createSession } from "./core/session.js";

try {
  const config = createDefaultConfig();
  const session = createSession();
  const transport = new StdioServerTransport();
  transport.onmessage = (message) => {
    const out = processLine(JSON.stringify(message), config, session);
    if (out !== null) {
      void transport.send(JSON.parse(out)).catch(() => {});
    }
  };
  void transport.start().catch((error: unknown) => {
    console.error("ai-company-mcp: stdio transport failed:", error);
    process.exitCode = 1;
  });
} catch (error) {
  // FR-021: startup failures carry the stable COMPANY_* code on stderr so
  // hosts can match on it; never start serving from a failed config.
  if (error instanceof CompanyError) {
    console.error(
      `ai-company-mcp: startup failed: ${error.errorName}: ${error.message}`
    );
  } else {
    console.error("ai-company-mcp: startup failed:", error);
  }
  process.exitCode = 1;
}
