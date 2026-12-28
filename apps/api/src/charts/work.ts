// The thread's side of charts.ts: places a chart, or draws one as a PDF.

import { parentPort, workerData } from "node:worker_threads";
import sharp from "sharp";
import type { ChartData } from "@atavus/layout/chart";
import { chartKind } from "@atavus/layout/charts";
import { sheetsFor } from "@atavus/layout/paper";
import { shared } from "@atavus/layout/share";
import { say, t, makeWriting, writingFrom, type Pack, decodeGraph, displayName } from "@atavus/model";
import { thumbnail } from "../thumbs";
import { PdfCanvas, SvgCanvas, type Canvas } from "./canvas";
import type { ChartJob } from "./charts";
import { drawFanPdf } from "./draw-fan";
import { drawTimePdf } from "./draw-time";
import { drawMap, PAPER } from "./draw-map";

const job = workerData as ChartJob & { pack?: Pack }, words = { ...makeWriting("short", ""), pack: job.pack };
writingFrom(() => words); // those of whoever asked for it
const g = decodeGraph(JSON.parse(job.graph));

if (job.kind === "place") parentPort!.postMessage(JSON.stringify(chartKind(job.chart)!.make(g, job.person, job.values)));
else {
  const { chart, graph, was } = shared(JSON.parse(job.chart) as ChartData, g, { hide: new Set(job.hide), names: job.names }), photos = new Map<string, Buffer>();
  const now = new Map([...was].map(([id, old]) => [old, id])), homeId = job.homeId && now.get(job.homeId);
  await Promise.all(job.photos.map(async ({ id, ...p }) => {
    try {
      photos.set(now.get(id)!, await sharp(await thumbnail({ mediaDir: job.mediaDir, ...p, size: 128 })).resize(chart.fan ? 124 : 114, 124, { fit: "cover", position: "top" })
        .flatten({ background: "#ffffff" }).toColourspace("srgb").jpeg({ quality: 72 }).toBuffer());
    } catch { /* a picture that can't be read: initials instead */ }
  }));
  const kind = chartKind(job.of)!, about = kind.person ? graph.persons.get(chart.around) : undefined;
  const named = () => (about ? `${say(kind.label)}: ${displayName(about)}` : t("Family tree")), title = job.title?.trim() || named();
  const look = { paper: job.plain ? undefined : PAPER, homeId, photo: (id: string) => photos.get(id) };
  const draw = <C extends Canvas>(c: C) => { if (chart.fan) drawFanPdf(c, chart, graph, look); else if (chart.time) drawTimePdf(c, chart, graph, look); else drawMap(c, chart, graph, look); return c; };
  parentPort!.postMessage(job.as === "svg" ? draw(new SvgCanvas(chart.w, chart.h)).done(title)
    : draw(new PdfCanvas(chart.w, chart.h)).done(title, job.paper && sheetsFor(chart, job.paper, job.size ?? "medium")));
}
