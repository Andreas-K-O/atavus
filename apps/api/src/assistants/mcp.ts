// The connection for AI apps: the Model Context Protocol over HTTP. Every
// request stands by itself, so there is nothing to keep between them. It speaks
// the revision of July 2026 (no greeting, the version with each request) and
// the ones before it (initialize first), since apps are slow to follow.

import { EditError } from "@atavus/model";
import type { Who } from "../accounts/access";
import type { TreeState } from "../tree-state";
import { INSTRUCTIONS } from "./guide";
import { callTool, toolList } from "./tools";

const NEW = "2026-07-28", OLD = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"], ALL = [NEW, ...OLD];
const SERVER = { name: "atavus", title: "Atavus family tree", version: "1.0.0" }, CAN = { tools: {} }, IO = "io.modelcontextprotocol/";
/** How long an app may keep the list of tools: it only changes with a new version of the program. */
const KEEP = { ttlMs: 300_000, cacheScope: "private" };

type Headers = Record<string, unknown>;
export interface Answer { code: number; /** Nothing: it was only told us something. */ body?: object }
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});
const plain = (v: unknown) => { const m = /^=\?base64\?(.*)\?=$/.exec(String(v ?? "")); return m ? Buffer.from(m[1]!, "base64").toString("utf8") : v; };

const greeting = (wanted: unknown) => ({ protocolVersion: OLD.includes(String(wanted)) ? String(wanted) : OLD[0]!, capabilities: CAN, serverInfo: SERVER, instructions: INSTRUCTIONS });
const discovered = { supportedVersions: ALL, capabilities: CAN, instructions: INSTRUCTIONS, ...KEEP };
const finished = (result: object) => ({ resultType: "complete", ...result, _meta: { [`${IO}serverInfo`]: SERVER } });

/** What the extension on someone's computer says itself while Atavus is closed. */
export const known = (looks: boolean) => ({ versions: OLD, initialize: greeting(undefined), "server/discover": finished(discovered), "tools/list": finished({ tools: toolList(looks, true), ...KEEP }) });

export async function mcp(s: TreeState, who: Who, headers: Headers, sent: unknown): Promise<Answer> {
  const m = obj(sent), params = obj(m.params), id = typeof m.id === "string" || typeof m.id === "number" ? m.id : undefined, method = m.method;
  const wrong = (http: number, code: number, message: string, data?: object): Answer => ({ code: http, body: { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data && { data }) } } });
  if (m.jsonrpc !== "2.0" || (typeof method !== "string" && !("result" in m || "error" in m))) return wrong(400, -32600, "Not a JSON-RPC message.");
  if (id === undefined || typeof method !== "string") return { code: 202 };

  const inHead = headers["mcp-protocol-version"], inBody = obj(params._meta)[`${IO}protocolVersion`], version = inBody ?? inHead, isNew = version === NEW;
  if (method !== "initialize") {
    if (version !== undefined && !ALL.includes(String(version))) return wrong(400, -32022, "Unsupported protocol version", { supported: ALL, requested: String(version) });
    if (isNew) {
      if (inHead !== inBody) return wrong(400, -32020, "MCP-Protocol-Version does not match the request.");
      if (headers["mcp-method"] !== method) return wrong(400, -32020, "Mcp-Method does not match the request.");
      if (method === "tools/call" && plain(headers["mcp-name"]) !== params.name) return wrong(400, -32020, "Mcp-Name does not match the request.");
    }
  }
  const right = (result: object): Answer => ({ code: 200, body: { jsonrpc: "2.0", id, result: isNew ? finished(result) : result } });
  const local = headers["x-atavus-extension"] !== undefined;
  switch (method) {
    case "initialize": return right(greeting(params.protocolVersion));
    case "server/discover": return isNew ? right(discovered) : wrong(400, -32601, "Method not found");
    case "ping": return right({});
    case "tools/list": return right({ tools: toolList(!!who.guest, local), ...(isNew && KEEP) });
    case "tools/call": {
      try {
        const content = await callTool(s, who, String(params.name), params.arguments, local);
        return content ? right({ content }) : wrong(isNew ? 400 : 200, -32602, `Unknown tool: ${String(params.name).slice(0, 100)}`);
      } catch (e) {
        if (e instanceof EditError) return right({ content: [{ type: "text", text: e.message }], isError: true });
        throw e;
      }
    }
    default: return wrong(isNew ? 404 : 200, -32601, "Method not found");
  }
}
