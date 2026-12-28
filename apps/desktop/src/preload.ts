// What the page can ask of the window it is in (apps/web/src/print.ts).
import { contextBridge, ipcRenderer } from "electron";

if (location.protocol === "http:") contextBridge.exposeInMainWorld("atavusWindow", {
  printPage: (title: string, html: string) => ipcRenderer.invoke("print-page", title, html),
  printPdf: (title: string, bytes: Uint8Array) => ipcRenderer.invoke("print-pdf", title, bytes),
});
