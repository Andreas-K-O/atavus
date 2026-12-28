// The thread's side of faces.ts: one picture after the other.

import { parentPort } from "node:worker_threads";
import sharp from "sharp";
import { findFaces, network } from "./find";

sharp.concurrency(1);
parentPort!.on("message", async (file: string) => {
  await network(); // fails for all of them, not for this picture
  parentPort!.postMessage(await findFaces(file).catch(() => null)); // null: it can't be read
});
