// The print window. A browser has one with the pages in it; the program with a
// window of its own makes a PDF and shows that (apps/desktop/src/preview.ts).

interface OwnWindow { printPage(title: string, html: string): Promise<void>; printPdf(title: string, bytes: Uint8Array): Promise<void> }
const own = () => (window as unknown as { atavusWindow?: OwnWindow }).atavusWindow;

/** What is in a frame, as it is now. The title is suggested as the name of the PDF. */
export async function printFrame(w: Window, title: string): Promise<void> {
  const o = own();
  if (o) try { return await o.printPage(title, `<!doctype html>${w.document.documentElement.outerHTML}`); } catch (e) { console.error(e); } // the print window of the computer, then
  const was = document.title;
  document.title = title;
  w.addEventListener("afterprint", () => { document.title = was; }, { once: true });
  w.focus();
  w.print();
}
/** False: not in a window of its own, so the browser has to. */
export async function printFile(file: Blob, title: string): Promise<boolean> {
  const o = own();
  if (!o) return false;
  try { await o.printPdf(title, new Uint8Array(await file.arrayBuffer())); return true; } catch (e) { console.error(e); return false; }
}
