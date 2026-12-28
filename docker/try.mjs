// Tries a finished image: does it start as compose.yaml starts it, and does what
// depends on the kind of processor work (pictures, faces, charts)?
//   node docker/try.mjs <image>
import { execFileSync } from "node:child_process";
import { deflateSync, crc32 } from "node:zlib";

const image = process.argv[2], name = "atavus-try", volume = "atavus-try-data", port = 5199, url = `http://127.0.0.1:${port}`;
if (!image) throw new Error("Which image?");
const docker = (...a) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const quiet = (...a) => { try { docker(...a); } catch { /* it was not there */ } };
const need = (ok, what) => { if (!ok) throw new Error(what); console.log(`ok  ${what}`); };
const run = (...env) => docker("run", "-d", "--init", "--name", name, "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "-p", `127.0.0.1:${port}:5181`, "-v", `${volume}:/data`, ...env, image);
const healthy = async () => {
  for (let i = 0; i < 120; i++) { if (docker("inspect", "-f", "{{.State.Health.Status}}", name) === "healthy") return; await new Promise((r) => setTimeout(r, 500)); }
  throw new Error("it does not become healthy");
};
/** A grey square, as a PNG. */
function png(n) {
  const part = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(b)); return Buffer.concat([len, b, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(Buffer.alloc((n + 1) * n, 128))), part("IEND", Buffer.alloc(0))]);
}

const clean = () => { quiet("rm", "-f", name); quiet("volume", "rm", volume); };
clean();
try {
  run();
  await healthy();
  need((await fetch(`${url}/api/trees`)).status === 401, "nobody gets in without an account");
  need((await (await fetch(url)).text()).includes("<html"), "the page is there");
  docker("rm", "-f", name);

  run("-e", "ATAVUS_LOGIN=off");
  await healthy();
  const { id } = await (await fetch(`${url}/api/trees`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"example":true}' })).json();
  const at = `${url}/t/${id}/api`, bytes = async (r) => Buffer.from(await r.arrayBuffer());
  need((await bytes(await fetch(`${at}/charts/chart.pdf?person=p20`))).subarray(0, 4).toString() === "%PDF", "a chart as PDF");
  const { mediaId } = await (await fetch(`${at}/media/upload?name=a.png&owner=person:p20`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: png(400) })).json();
  need((await fetch(`${at}/media/${mediaId}/thumb`)).ok, "a small picture of a photo");
  need((await fetch(`${at}/media/${mediaId}/faces`, { method: "POST" })).ok, "looking for faces in it");
  docker("stop", "-t", "60", name);
  need(docker("inspect", "-f", "{{.State.ExitCode}}", name) === "0", "it stops by itself when asked to");
  docker("start", name);
  await healthy();
  need((await (await fetch(`${url}/api/trees`)).text()).includes(id), "the tree is still there afterwards");
  need(!/"level":[56]0/.test(docker("logs", name)), "no errors in the log");
  console.log(docker("exec", name, "node", "-p", "process.arch + ', Node ' + process.version"));
} catch (e) {
  try { console.error(docker("logs", "--tail", "40", name)); } catch { /* it never started */ }
  throw e;
} finally { clean(); }
