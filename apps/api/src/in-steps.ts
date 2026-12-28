/** How long others may have to wait for a step, in milliseconds. */
const SLICE = 15;

/** Runs something long in short steps, with everything else the server is asked for in between. */
export async function inSteps<T>(steps: Iterator<unknown, T>): Promise<T> {
  for (let since = performance.now(); ; ) {
    const s = steps.next();
    if (s.done) return s.value;
    if (performance.now() - since > SLICE) { await new Promise((r) => setImmediate(r)); since = performance.now(); }
  }
}
