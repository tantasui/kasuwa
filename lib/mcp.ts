/**
 * MyShop AI MCP server. Connect it to Claude (claude.ai → Settings → Connectors →
 * Add custom connector → https://YOUR-APP/mcp) and talk to it:
 *   Sellers: "Make me a store for my ankara bags…"  → create_store, add_product…
 *   Buyers:  "Find me a gift under ₦30k and buy it" → find_products, buy_product
 * The tools themselves (schemas + handlers) live in lib/tools.ts.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MCP_INSTRUCTIONS, tools, type ToolDef, type ToolOutput } from "./tools";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = ({ summary, data }: ToolOutput): ToolResult => ({
  content: [{ type: "text", text: data === undefined ? summary : `${summary}\n\n${JSON.stringify(data, null, 2)}` }],
});
const fail = (e: unknown): ToolResult => ({
  content: [{ type: "text", text: `Error: ${e instanceof Error ? e.message : String(e)}` }],
  isError: true,
});

export function buildMcpServer() {
  const server = new McpServer({ name: "myshopai", version: "0.1.0" }, { instructions: MCP_INSTRUCTIONS });
  for (const [name, t] of Object.entries(tools) as [string, ToolDef][]) {
    server.registerTool(name, { title: t.title, description: t.description, inputSchema: t.inputSchema }, async (args: unknown) => {
      try {
        return ok(await t.handler(args as never));
      } catch (e) {
        return fail(e);
      }
    });
  }
  return server;
}
