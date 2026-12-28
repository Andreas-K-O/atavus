// The timeline in the PDF: layout/timeline.ts draws it, this is the pen.

import type { ChartData } from "@atavus/layout/chart";
import { drawTime } from "@atavus/layout/timeline";
import type { FamilyGraph } from "@atavus/model";
import { fit, textWidth, type Canvas } from "./canvas";
import { ACCENT, INK, PEOPLE, SOFT } from "./draw-map";

export function drawTimePdf(c: Canvas, m: ChartData, g: FamilyGraph, x: { paper?: string; homeId?: string }) {
  if (x.paper) c.rect(0, 0, m.w, m.h, { fill: x.paper });
  drawTime({
    // the ground of the years: nothing when the drawing has no background
    shape: (p, fill) => { if (fill) c.poly(p, { fill }, true); },
    disc: (a, b, r, fill) => c.round(a - r, b - r, 2 * r, 2 * r, r, fill),
    text: (a, b, turn, t, size, color, bold) => c.text(a, b, t, { size, color, bold, turn, align: "center" }),
    width: (t, size, bold) => textWidth(t, size, bold),
    fit: (t, size, room, bold) => fit(t, size, room, bold),
    photo: () => false,
    sees: () => true,
  }, m, g, { dark: false, ink: INK, soft: SOFT, faint: x.paper ? "#ebe3d5" : "#f3efe8", line: x.paper ? "#ddd3c2" : "#e2dcd1", paper: x.paper ?? "", people: PEOPLE, marks: [{ id: x.homeId, colour: ACCENT }] });
}
