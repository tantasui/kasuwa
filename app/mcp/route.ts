/**
 * Remote MCP endpoint (Streamable HTTP, stateless). Add this URL to Claude as a
 * custom connector: https://YOUR-APP/mcp
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildMcpServer } from "@/lib/mcp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(req: Request): Promise<Response> {
  // Stateless: a fresh server + transport per request. No sessions to lose on serverless.
  const server = buildMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // Let the response flush before closing.
    setTimeout(() => {
      transport.close().catch(() => undefined);
      server.close().catch(() => undefined);
    }, 0);
  }
}

export { handle as GET, handle as POST, handle as DELETE };
