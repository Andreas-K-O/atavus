// The fan in the PDF: layout/fan.ts draws it, this is the pen.

import type { ChartData } from "@atavus/layout/chart";
import { drawFan } from "@atavus/layout/fan";
import type { FamilyGraph } from "@atavus/model";
import { fit, textWidth, type Canvas } from "./canvas";
import { ACCENT, INK, PEOPLE, SOFT } from "./draw-map";

export function drawFanPdf(c: Canvas, m: ChartData, g: FamilyGraph, x: { paper?: string; homeId?: string; photo: (id: string) => Buffer | undefined }) {
  const disc = (a: number, b: number, r: number, fill: string) => c.round(a - r, b - r, 2 * r, 2 * r, r, fill);
  if (x.paper) c.rect(0, 0, m.w, m.h, { fill: x.paper });
  drawFan({
    shape: (p, fill) => c.poly(p, { fill }, true),
    disc,
    text: (a, b, turn, t, size, color, bold) => c.text(a, b, t, { size, color, bold, turn, align: "center" }),
    width: (t, size, bold) => textWidth(t, size, bold),
    fit: (t, size, room, bold) => fit(t, size, room, bold),
    photo: (p, a, b, r) => { const pic = x.photo(p.id); if (pic) c.image(pic, a - r, b - r, 2 * r, 2 * r, [r, r, r, r]); return !!pic; },
    sees: () => true,
  }, m, g, { dark: false, ink: INK, soft: SOFT, faint: "#ebe4d7", people: PEOPLE, marks: [{ id: x.homeId, colour: ACCENT }] });
}
