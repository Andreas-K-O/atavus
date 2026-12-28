// Printing. The print window of the computer shows no pages here, and can't
// always save a PDF. So what is to be printed is first made a PDF and shown,
// with buttons to print and to save it.

import { mkdirSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from "electron";
import { PAPER } from "./browser";

/** `folder` is emptied when the program starts and when it is closed. */
export function preview(program: () => string, folder: string): void {
  try { rmSync(folder, { recursive: true, force: true }); } catch { /* still open in something else */ }
  let n = 0;
  /** A name for the file, which the buttons suggest. */
  const place = (title: string, type: string) => { const dir = join(folder, String(++n)); mkdirSync(dir, { recursive: true }); return join(dir, `${title.replace(/[\\/:*?"<>|\0-\x1f]+/g, " ").trim().replace(/\.+$/, "").slice(0, 100) || "Atavus"}.${type}`); }; // not shown
  const mine = (e: IpcMainInvokeEvent) => { if (!program() || e.senderFrame?.origin !== program()) throw new Error("Only for the program itself."); }; // not shown
  const show = async (e: IpcMainInvokeEvent, file: string) => {
    const over = BrowserWindow.fromWebContents(e.sender)?.getNormalBounds();
    const w = new BrowserWindow({ width: 1000, height: Math.max(600, over?.height ?? 860), backgroundColor: PAPER, icon: join(import.meta.dirname, "icon.png"), webPreferences: { spellcheck: false } });
    w.setMenuBarVisibility(false);
    await w.loadFile(file);
  };
  ipcMain.handle("print-pdf", async (e, title: unknown, bytes: unknown) => {
    mine(e);
    if (!(bytes instanceof Uint8Array)) throw new Error("Not a file."); // not shown
    const file = place(String(title), "pdf");
    await writeFile(file, bytes); await show(e, file);
  });
  ipcMain.handle("print-page", async (e, title: unknown, html: unknown) => {
    mine(e);
    const page = place(String(title), "html"), file = page.replace(/html$/, "pdf");
    await writeFile(page, String(html));
    const w = new BrowserWindow({ show: false, width: 1000, height: 1400, webPreferences: { javascript: false, spellcheck: false } });
    try { await w.loadFile(page); await writeFile(file, await w.webContents.printToPDF({ preferCSSPageSize: true, displayHeaderFooter: false, generateDocumentOutline: true })); } finally { w.destroy(); rmSync(page, { force: true }); }
    await show(e, file);
  });
}
