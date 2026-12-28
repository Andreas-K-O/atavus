// What a browser does by itself, and a window of one's own has to be told:
// where links go, the menu of the right button, the keys, and what a page may ask for.

import { app, BrowserWindow, dialog, Menu, type MenuItemConstructorOptions, session, shell } from "electron";
import { t } from "@atavus/model";

export const PAPER = "#fffdf7";
const outside = (u: string) => { if (/^(https?|mailto):/i.test(u)) void shell.openExternal(u); };

/** The windows show the program and nothing else: other addresses open in the usual browser. `stays`: they chose not to close. */
export function guard(program: () => string, stays: () => void): void {
  const ours = (u: string) => { try { return !!program() && new URL(u).origin === program(); } catch { return false; } }; // also blob: of the program
  const windows = session.defaultSession;
  app.on("web-contents-created", (_e, page) => {
    page.setWindowOpenHandler(({ url }) => {
      if (ours(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: PAPER, webPreferences: { spellcheck: false } } };
      outside(url);
      return { action: "deny" };
    });
    page.on("did-create-window", (w) => { w.setMenuBarVisibility(false); });
    page.on("will-frame-navigate", (e) => {
      if (ours(e.url) || (!e.isMainFrame && /^(about|chrome-extension):/.test(e.url))) return; // the second: what shows a PDF
      e.preventDefault(); outside(e.url);
    });
    page.on("will-prevent-unload", (e) => {
      const w = BrowserWindow.fromWebContents(page), buttons = [t("Keep writing"), t("Close without saving")];
      const o = { type: "question" as const, title: "Atavus", message: t("What you have written is not saved yet."), buttons, defaultId: 0, cancelId: 0, noLink: true }; // not shown
      if ((w ? dialog.showMessageBoxSync(w, o) : dialog.showMessageBoxSync(o)) === 1) e.preventDefault(); else stays(); // prevented: the page's wish to stay
    });
    page.on("context-menu", (_e, p) => {
      const f = p.editFlags, items: MenuItemConstructorOptions[] = [];
      if (p.isEditable) items.push({ role: "cut", label: t("Cut"), enabled: f.canCut });
      if (p.isEditable || p.selectionText.trim()) items.push({ role: "copy", label: t("Copy"), enabled: f.canCopy });
      if (p.isEditable) items.push({ role: "paste", label: t("Paste"), enabled: f.canPaste }, { role: "selectAll", label: t("Select all") });
      if (p.mediaType === "image") items.push({ label: t("Copy the picture"), click: () => page.copyImageAt(p.x, p.y) }, { label: t("Save the picture…"), click: () => page.downloadURL(p.srcURL) });
      if (items.length) Menu.buildFromTemplate(items).popup();
    });
  });
  // a link that opens a new window, but is a file to save: the window stays empty
  windows.on("will-download", (_e, item, page) => {
    const w = page && BrowserWindow.fromWebContents(page);
    if (w && !page.getURL()) { w.hide(); item.once("done", () => { if (!w.isDestroyed()) w.close(); }); }
  });
  const allowed = new Set(["clipboard-sanitized-write", "fullscreen"]);
  windows.setPermissionRequestHandler((page, what, answer) => answer(allowed.has(what) && ours(page.getURL())));
  windows.setPermissionCheckHandler((_page, what, from) => allowed.has(what) && ours(from));
}

/** Not seen on Windows and Linux, only there for the keys; a Mac shows it. */
export function menu(main: () => BrowserWindow | undefined): void {
  const mac = process.platform === "darwin";
  const go = (back: boolean) => () => { const h = main()?.webContents.navigationHistory; if (back) { if (h?.canGoBack()) h.goBack(); } else if (h?.canGoForward()) h.goForward(); };
  const view: MenuItemConstructorOptions = { role: "viewMenu", submenu: [
    { id: "back", accelerator: mac ? "Cmd+[" : "Alt+Left", label: "←", click: go(true) }, { id: "forward", accelerator: mac ? "Cmd+]" : "Alt+Right", label: "→", click: go(false) },
    { role: "reload" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomIn", accelerator: "CommandOrControl+=", visible: false }, { role: "zoomOut" }, { role: "togglefullscreen" },
  ] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(mac ? [{ role: "appMenu" as const }] : []), { role: "editMenu" }, view, ...(mac ? [{ role: "windowMenu" as const }] : [])]));
}
