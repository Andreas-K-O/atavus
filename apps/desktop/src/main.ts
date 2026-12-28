// The program on a computer of one's own: a window (Electron), and the server
// beside it, which is stopped when the window is closed. Everything of the
// user's is in the folder they chose the first time (home.ts), never beside the
// program. ATAVUS_DATA names another folder, without asking.
//
// What the window keeps for itself (the theme and the like) is in that folder
// too, and Electron wants to know where before anything else. So a question
// about the folder is asked by a program that has nothing open (ask), which
// then starts again (run).

import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, screen, session } from "electron";
import { t } from "@atavus/model";
import { choose, chosen, fit, HomeError, type Moved, move, ready, same, SETTINGS, suggested, treesIn, worry } from "./home";
import { guard, menu, PAPER } from "./browser";
import { preview } from "./preview";
import { speak } from "./words";

const NAME = "Atavus", FIRST_PORT = 47810; // the same each time: the page forgets the theme with another, and AI apps have it in their settings (names: not shown)
const here = dirname(fileURLToPath(import.meta.url)), packed = join(here, "server"), languages = join(packed, "languages");
const program = dirname(process.execPath), MOVE = "--move-trees", LANGUAGE = "--words=";
const given = process.env.ATAVUS_DATA, asked = process.argv.find((a) => a.startsWith(LANGUAGE))?.slice(LANGUAGE.length);
/** Earlier versions kept the trees beside the program. */
const old = join(program, "data"), left = join(old, "stays-here.txt");
const hadBeside = () => (existsSync(left) ? 0 : treesIn(old));
const read = (file: string) => { try { return readFileSync(file, "utf8").trim(); } catch { return undefined; } };
const words = (code?: string) => speak(languages, [code ?? "", process.env.ATAVUS_LANGUAGE ?? "", ...app.getPreferredSystemLanguages()].filter(Boolean));
const stopped = (e: unknown) => dialog.showErrorBox(NAME, `${t("The program could not start.")}\n\n${e instanceof Error ? e.message : String(e)}`);

app.setName(NAME);
if (process.platform === "win32" && !process.windowsStore) app.setAppUserModelId(NAME);
words(asked);

const accepted = (data: string) => !worry(data) || read(join(data, "place-accepted.txt")) === data;
const data = given ? resolve(given) : chosen();
const settled = data && (given || existsSync(data)) && accepted(data) && !process.argv.includes(MOVE) && (given || !hadBeside() || same(old, data));
if (settled) {
  try { ready(data); app.setPath("userData", join(data, SETTINGS)); only(() => run(data)); } catch (e) { stopped(e); app.exit(1); }
} else {
  app.setPath("userData", join(tmpdir(), "atavus-asking"));
  only(async () => {
    const go = await ask();
    if (go) app.relaunch({ args: process.argv.slice(1).filter((a) => a !== MOVE && !a.startsWith(LANGUAGE)) });
    app.exit(0);
  });
}
/** One at a time for each folder: opening it again brings the window forward. */
function only(start: () => Promise<void>) {
  if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
  app.whenReady().then(start).catch((e) => { stopped(e); void stop(); });
}

// ---------------------------------------------------------------- where the trees are

const question = async (message: string, detail: string, buttons: string[], type: "question" | "warning" | "info" = "question") =>
  (await dialog.showMessageBox({ type, title: NAME, message, detail, buttons: [...buttons], defaultId: 0, cancelId: buttons.length - 1, noLink: true })).response;
const tell = (message: string, type: "info" | "warning" = "info") => dialog.showMessageBox({ type, title: NAME, message, buttons: [t("Continue")], noLink: true });

/** Whether to go on. */
async function ask(): Promise<boolean> {
  if (given) return agreed(data!);
  if (process.argv.includes(MOVE) && data && existsSync(data)) {
    for (;;) {
      const to = await where(data, t("Move your family trees"), t("Choose where to keep them from now on. Trees, photos and backups are moved there, and Atavus opens again."), t("Move"));
      if (!to || same(to, data)) return true;
      try { await bring(data, to); choose(to); return true; } catch (e) { await tell((e as Error).message, "warning"); }
    }
  }
  let dir = data;
  const had = hadBeside();
  while (dir && !existsSync(dir)) {
    const a = await question(t("Where are your family trees?"), t("Your family trees are in this folder, and it can't be found now:\n\n{folder}\n\nIf it is on another drive, connect that first.", { folder: dir }), [t("Look again"), t("Choose another folder…"), t("Cancel")]);
    if (a === 2) return false;
    if (a === 1) { const other = await where(undefined, t("Where are your family trees?"), t("Choose the folder they are in now. If you choose an empty folder, you start again without them."), t("Continue")); if (other) { ready(other); choose(dir = other); } }
  }
  if (!dir) {
    dir = await where(suggested(program), t("Welcome to Atavus"), had
      ? t("Atavus now keeps your trees in a folder of their own, so that they are safe when you replace the program. Those from your earlier version ({n}) will be moved there, with photos and backups.\n\nWhere do you want to keep them?", { n: had })
      : t("Where do you want to keep your family trees, with photos and backups? Most people can use the folder below. You can move them later, under Settings, Manage trees."), t("Continue"));
    if (!dir) return false;
    if (had && !same(old, dir)) await bring(old, dir);
    choose(dir);
  } else if (had && !same(old, dir)) {
    const a = await question(t("Move your family trees"), t("Family trees from an earlier version ({n}) are beside the program:\n{old}\n\nDo you want to move them to the folder with your other trees?\n{folder}", { n: had, old, folder: dir }), [t("Move them"), t("Leave them there"), t("Ask me later")]);
    if (a === 0) await bring(old, dir);
    else if (a === 1) writeFileSync(left, `${t("The trees in this folder are not shown in Atavus. Delete this file to be asked again.")}\n`);
    else { const go = await agreed(dir); if (go) later(); return go; }
  }
  return agreed(dir);
}
/** This once without asking about the trees beside the program: the folder is given instead. */
function later() { process.env.ATAVUS_DATA = data!; }

/** A folder to keep the trees in, ready to use. Nothing: they closed the question. */
async function where(fill: string | undefined, title: string, text: string, ok: string): Promise<string | undefined> {
  for (let dir = fill; ;) {
    if (dir) {
      const a = await question(title, `${text}\n\n${dir}`, [ok, t("Choose another folder…"), t("Cancel")]);
      if (a === 2) return undefined;
      if (a === 0) {
        try {
          const why = worry(dir);
          if (why && (await question(why, t("A family tree can be damaged there. A folder on a disk in this computer is safer, and the program can keep a second copy elsewhere (Settings, Backups).\n\nUse it anyway?"), [t("Choose another folder…"), t("Continue")], "warning")) === 0) { dir = await pick(dir) ?? dir; continue; }
          ready(dir);
          if (why) writeFileSync(join(dir, "place-accepted.txt"), dir);
          return dir;
        } catch (e) { await tell((e as Error).message, "warning"); }
      }
    } else if ((await question(title, text, [t("Choose another folder…"), t("Cancel")])) === 1) return undefined;
    dir = await pick(dir) ?? dir;
  }
}
async function pick(from: string | undefined): Promise<string | undefined> {
  const at = from && (existsSync(from) ? from : dirname(from));
  const { filePaths: [dir] } = await dialog.showOpenDialog({ title: t("Choose a folder for your family trees"), ...(at && { defaultPath: at }), properties: ["openDirectory", "createDirectory", "promptToCreate"] });
  if (!dir) return undefined;
  try { return fit(dir, program); } catch (e) { await tell((e as Error).message, "warning"); return undefined; }
}
/** A folder that can damage a tree is used only when they said so. */
async function agreed(dir: string): Promise<boolean> {
  ready(dir);
  if (accepted(dir)) return true;
  if ((await question(`${t("Your family trees are in {folder}.", { folder: dir })} ${worry(dir)!}`, t("A family tree can be damaged there. It is safer to move them to a disk in this computer, under Settings, Manage trees.\n\nStart anyway?"), [t("Continue"), t("Cancel")], "warning")) !== 0) return false;
  writeFileSync(join(dir, "place-accepted.txt"), dir);
  return true;
}
async function bring(from: string, to: string): Promise<void> {
  for (const d of [from, to]) if (await answers(read(join(d, "address.txt")))) throw new HomeError(t("Atavus is open with these trees in another window. Close that first, and try again."));
  const w = new BrowserWindow({ width: 420, height: 130, useContentSize: true, resizable: false, closable: false, minimizable: false, title: NAME, backgroundColor: PAPER, icon: join(here, "icon.png") });
  w.setMenuBarVisibility(false);
  await w.loadURL(note(t("Moving your family trees…")));
  let done: Moved;
  try { done = await move(from, to, (part) => { if (!w.isDestroyed()) w.setProgressBar(part); }); } finally { w.destroy(); }
  if (done.kept) await tell(t("Your family trees ({n}) are now in\n{folder}\n\nThat is another disk, so the old files are kept as well, in\n{old}\n\nYou can delete those when you have seen that everything is there.", { n: done.trees, folder: to, old: done.kept }));
}
/** A page with only that on it. */
const note = (text: string) => `data:text/html;charset=utf-8,${encodeURIComponent(`<title>${NAME}</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:${PAPER};color:#6b6255;font:16px system-ui"><p role="status">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p></body>`)}`;

// ---------------------------------------------------------------- the server and its window

let win: BrowserWindow | undefined, server: ChildProcess | undefined, url = "", stopping = false, home = "";
/** They want another folder for the trees, in this language. */ let moving: string | undefined;
/** Opened again while it was closing. */ let again = false;

const answers = (at: string | undefined) => (at && /^http:\/\/127\.0\.0\.1:\d+$/.test(at) ? fetch(`${at}/api/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false) : Promise.resolve(false)); // not shown

async function run(data: string) {
  home = data;
  app.on("second-instance", () => { if (stopping) { again = true; return; } if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
  app.on("window-all-closed", () => void stop());
  // closing the computer or Cmd + Q: windows first (they can hold something not saved), then stop()
  app.on("before-quit", (e) => { if (server && !stopping) { e.preventDefault(); if (win) win.close(); else void stop(); } });
  if (await answers(read(join(data, "address.txt")))) throw new HomeError(t("Atavus is open with these trees in another window. Close that first, and try again.")); // an earlier version: this one brings its window forward
  guard(() => url, () => { moving = undefined; });
  menu(() => win);
  preview(() => url, join(data, "to-print"));

  // the texts here follow the language chosen in the program
  const cookies = session.defaultSession.cookies;
  words((await cookies.get({ name: "atavus-language" }))[0]?.value);
  cookies.on("changed", (_e, c, _why, removed) => { if (c.name === "atavus-language" && !removed) words(c.value); });

  const sizes = join(data, "window.json");
  let was: { x: number; y: number; width: number; height: number; whole: boolean } | undefined; try { was = JSON.parse(readFileSync(sizes, "utf8")) as typeof was; } catch { /* the first time */ }
  const seen = was && screen.getAllDisplays().some(({ workArea: a }) => was.x < a.x + a.width - 80 && was.x + was.width > a.x + 80 && was.y >= a.y - 10 && was.y < a.y + a.height - 80); // a screen can be gone
  win = new BrowserWindow({
    width: 1280, height: 860, ...(was && seen && { x: was.x, y: was.y, width: was.width, height: was.height }), minWidth: 480, minHeight: 400,
    title: NAME, backgroundColor: PAPER, ...(process.platform !== "darwin" && { icon: join(here, "icon.png") }),
    webPreferences: { spellcheck: false, preload: join(here, "preload.cjs") }, // the spelling lists would be fetched from Google
  });
  win.setMenuBarVisibility(false);
  if (was?.whole !== false) win.maximize();
  win.on("close", () => { try { writeFileSync(sizes, JSON.stringify({ ...win!.getNormalBounds(), whole: win!.isMaximized() })); } catch { /* not worth stopping for */ } });
  win.on("closed", () => { win = undefined; for (const w of BrowserWindow.getAllWindows()) w.close(); }); // a photo opened by itself, say
  win.loadURL(note(t("Starting… The first time takes a little longer."))).catch(() => {});
  await serve(data);
  if (!win || stopping) return;
  await win.loadURL(url).catch((e: { code?: string }) => { if (e.code !== "ERR_ABORTED") throw e; }); // the page itself went on to another address
  win?.webContents.navigationHistory.clear(); // Back never goes to "Starting…"
}

const freePort = async () => {
  for (let p = FIRST_PORT; p < FIRST_PORT + 50; p++)
    if (await new Promise<boolean>((ok) => { const s = createServer().once("error", () => ok(false)).listen({ port: p, host: "127.0.0.1", exclusive: true }, () => s.close(() => ok(true))); })) return p;
  throw new HomeError(t("No free port was found."));
};

async function serve(data: string) {
  const port = await freePort(), at = `http://127.0.0.1:${port}`, log = join(data, "log.txt"), to = createWriteStream(log);
  const failed = () => new HomeError(t("The program could not start. What went wrong is at the end of this file:\n{file}", { file: log }));
  // settings meant for another copy of the program on this computer are not for this one
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(atavus|node|electron)_/i.test(k)));
  server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server.mjs"], {
    cwd: packed, windowsHide: true, stdio: "pipe",
    env: {
      ...env, ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), ATAVUS_LOGIN: "off", ATAVUS_STOP_WITH_PARENT: "1",
      ATAVUS_TREES: join(data, "trees"), ATAVUS_PLACES: join(data, "places"), ATAVUS_WEB: join(packed, "web"), ...(!given && { ATAVUS_MOVABLE: data }),
    },
  });
  server.stdin!.on("error", () => {});
  server.stderr!.pipe(to, { end: false });
  createInterface({ input: server.stdout! }).on("line", (line) => {
    const m = /^atavus: move the trees ?([\w-]*)/.exec(line);
    if (m) { moving = m[1] || "en"; win?.close(); } else to.write(`${line}\n`);
  });
  let gone = false;
  server.once("error", (e) => { gone = true; to.write(`${e.message}\n`); });
  server.once("exit", () => { gone = true; if (url && !stopping) { stopped(failed()); void stop(); } });
  for (const until = Date.now() + 60_000; !(await answers(at)); await new Promise((ok) => setTimeout(ok, 30))) {
    if (stopping) return;
    if (gone || Date.now() > until) throw failed();
  }
  writeFileSync(join(data, "address.txt"), at); // for an earlier version, and for moving the trees
  url = at;
}

/** The server hears that nobody holds the other end any more; it saves, makes a backup that is due, and stops. */
async function stop() {
  if (stopping) return;
  stopping = true;
  if (server && server.exitCode === null && server.signalCode === null && server.pid) {
    const s = server, gone = new Promise((ok) => s.once("exit", ok));
    if (home) rmSync(join(home, "address.txt"), { force: true });
    s.stdin!.end();
    const late = setTimeout(() => s.kill(), 5 * 60_000);
    await gone; clearTimeout(late);
  }
  if (home) try { rmSync(join(home, "to-print"), { recursive: true, force: true }); } catch { /* next time */ }
  const args = process.argv.slice(1).filter((a) => a !== MOVE && !a.startsWith(LANGUAGE));
  if (moving !== undefined) app.relaunch({ args: [...args, MOVE, LANGUAGE + moving] }); else if (again) app.relaunch({ args });
  app.exit(0);
}
