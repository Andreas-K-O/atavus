// Starts work.ts in a thread: threads do not take over tsx from the server.
import { register } from "tsx/esm/api";

register();
await import("./work.ts");
