// The extension for Claude Desktop: that app starts a small program on the same
// computer and talks to it in lines; the program passes each line on to Atavus,
// and is the one that can read a scan from the disk. A .mcpb file is a zip.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { ZipWriter } from "@atavus/store";
import { KEY_HEADER } from "./keys";
import { known } from "./mcp";

export interface ExtensionFor { /** Of the tree, as an id fit for a name. */ id: string; tree: string; suggest: boolean; /** …/t/family/api/mcp */ address: string; key: string }

/** What the connection is called in an app: many take only a to z, digits and dashes, and not much of it. */
export function plainName(tree: string): string {
  const own: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ð: "d", þ: "th", ł: "l", đ: "d" };
  const word = tree.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x00-\x7f]/g, (c) => own[c] ?? "").replace(/[^a-z0-9]+/g, "-").slice(0, 20).replace(/^-+|-+$/g, "");
  return `atavus-${word.length > 1 ? word : createHash("md5").update(tree).digest("hex").slice(0, 6)}`; // a name in another script
}

/** Nothing but what is in Node itself, from version 18. */
const PROGRAM = String.raw`// Passes what the app asks on to Atavus, and the answers back.
const { readFileSync, statSync } = require("fs"), { basename, join, isAbsolute } = require("path");
const read = (f) => JSON.parse(readFileSync(join(__dirname, f), "utf8"));
const { address, key } = read("connection.json"), known = read("known.json"), META = "io.modelcontextprotocol/protocolVersion";
let agreed;

class Trouble extends Error {}
async function ask(url, headers, body) {
  let r;
  try { r = await fetch(url, { method: "POST", headers: { "${KEY_HEADER}": key, "x-atavus-extension": "1", ...headers }, body, redirect: "manual", signal: AbortSignal.timeout(120000) }); }
  catch (e) { throw new Trouble("Atavus does not answer at " + new URL(address).origin + ". Ask the user whether it is open: on their own computer it only runs while its window is open." + (e.cause && e.cause.code ? " (" + e.cause.code + ")" : "")); }
  if (r.status >= 300 && r.status < 400) throw new Trouble("Something in front of Atavus asks for a sign-in at " + new URL(address).origin + ". The user should connect again in Atavus, with its address on their own network.");
  return { status: r.status, text: await r.text() };
}
const inJson = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

async function sendFile(path) {
  if (typeof path !== "string" || !isAbsolute(path)) throw new Trouble("Give the whole path of the file.");
  if (!/\.(jpe?g|png|webp|gif|tiff?|bmp|heic|pdf)$/i.test(path)) throw new Trouble("Only pictures and PDF files can be sent.");
  let body;
  try { if (statSync(path).size > 30 * 1024 * 1024) throw new Trouble("This file is too big: at most 30 MB."); body = readFileSync(path); }
  catch (e) { throw e instanceof Trouble ? e : new Trouble("This file can't be read. Is the path right?"); }
  const { status, text } = await ask(address + "/file?name=" + encodeURIComponent(basename(path)), { "content-type": "application/octet-stream" }, body);
  if (status !== 200) throw new Trouble((inJson(text) || {}).error || text.trim() || "The file was not taken.");
  return text.trim();
}

async function answer(m) {
  const params = m.params || {}, now = (params._meta || {})[META], version = now || (m.method === "initialize" ? undefined : agreed);
  const done = (result) => ({ jsonrpc: "2.0", id: m.id, result: now ? { resultType: "complete", ...result } : result });
  try {
    if (m.method === "tools/call" && params.name === "send_file") return done({ content: [{ type: "text", text: await sendFile((params.arguments || {}).path) }] });
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", ...(version && { "mcp-protocol-version": version }) };
    if (now) { headers["mcp-method"] = String(m.method); if (params.name) headers["mcp-name"] = "=?base64?" + Buffer.from(String(params.name)).toString("base64") + "?="; }
    const { text } = await ask(address, headers, JSON.stringify(m)), got = inJson(text);
    if (m.id === undefined) return;
    if (!got || got.jsonrpc !== "2.0") throw new Trouble((got && got.error) || "Atavus gave an answer that can't be read.");
    if (m.method === "initialize" && got.result) agreed = got.result.protocolVersion;
    return got;
  } catch (e) {
    if (m.id === undefined) return;
    const text = e instanceof Trouble ? e.message : "The extension failed: " + e.message;
    if (m.method === "tools/call") return done({ content: [{ type: "text", text }], isError: true });
    // Atavus may be opened later: the app should have the tools by then
    if (m.method === "initialize") { agreed = known.versions.includes(params.protocolVersion) ? params.protocolVersion : known.versions[0]; return done({ ...known.initialize, protocolVersion: agreed }); }
    if (m.method === "tools/list" || (m.method === "server/discover" && now)) return done(known[m.method]);
    if (m.method === "ping") return done({});
    return { jsonrpc: "2.0", id: m.id, error: { code: -32000, message: text } };
  }
}

let left = "";
process.stdin.setEncoding("utf8").on("data", (d) => {
  const lines = (left + d).split("\n");
  left = lines.pop();
  for (const l of lines) {
    if (!l.trim()) continue;
    const m = inJson(l);
    if (!m || typeof m !== "object") { process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}\n'); continue; }
    answer(m).then((a) => { if (a) process.stdout.write(JSON.stringify(a) + "\n"); });
  }
});
`;

export async function extensionFiles(f: ExtensionFor, webDir?: string): Promise<[string, string | Buffer][]> {
  const icon = webDir && join(webDir, "icon.svg"), looks = !f.suggest;
  const manifest = {
    manifest_version: "0.3", name: plainName(f.id), display_name: `Atavus: ${f.tree}`, version: "1.0.0", author: { name: "Atavus" },
    description: `Look in the family tree “${f.tree}”${f.suggest ? " and suggest changes, which you approve in Atavus" : ""}.`,
    ...(icon && existsSync(icon) && { icon: "icon.png" }),
    server: { type: "node", entry_point: "server/index.js", mcp_config: { command: "node", args: ["${__dirname}/server/index.js"], env: {} } },
    compatibility: { platforms: ["win32", "darwin", "linux"], runtimes: { node: ">=18.0.0" } },
  };
  return [
    ["manifest.json", JSON.stringify(manifest, null, 2)], ["server/index.js", PROGRAM], ["server/connection.json", JSON.stringify({ address: f.address, key: f.key })], ["server/known.json", JSON.stringify(known(looks))],
    ...("icon" in manifest ? [["icon.png", await sharp(icon as string, { density: 300 }).resize(256, 256).png().toBuffer()] as [string, Buffer]] : []),
  ];
}
export async function extension(f: ExtensionFor, webDir?: string): Promise<Buffer> {
  const zip = new ZipWriter();
  for (const [name, body] of await extensionFiles(f, webDir)) zip.add(name, body as string);
  zip.close();
  return zip.bytes();
}
