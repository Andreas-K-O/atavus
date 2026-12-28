// Point a place out on the map. The other places of the tree are shown, to
// find the way; the outlines are too coarse for a single farm, so it is saved
// as rough unless said otherwise.

import { t } from "@atavus/model";
import { useEffect, useRef, useState } from "react";
import { WORLD } from "@atavus/geo/world";
import type { MapFacts } from "@atavus/model";
import { api, errorText } from "../api";
import { Dialog } from "../editors";
import { lookOf, MapView, spotOf } from "./MapView";

export function PickSpot({ name, chain, at, roughly = true, onClose, onPick }: { name: string; chain: string; /** Where it is now, or may be. */ at?: { lat: number; long: number }; /** Ask whether it is only roughly there. */ roughly?: boolean; onClose: () => void; onPick: (at: { lat: number; long: number }, rough: boolean) => Promise<void> | void }) {
  const host = useRef<HTMLDivElement>(null), view = useRef<MapView>(null);
  const [spot, setSpot] = useState(at);
  const [rough, setRough] = useState(true);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const look = lookOf(host.current!), v = new MapView(host.current!, () => look);
    let live = true;
    v.picking = true;
    v.events.spot = (p) => setSpot({ lat: Math.round(p.lat * 1e5) / 1e5, long: Math.round(p.long * 1e5) / 1e5 });
    v.events.error = (e) => setError(errorText(e));
    view.current = v;
    if (at) { const [x, y] = spotOf(at.lat, at.long); v.pin = { x, y }; v.go(x, y, 0.06, false); } else v.go(WORLD * 0.5, WORLD * 0.38, 0.0011, false);
    api.map().then((m) => {
      if (!live) return;
      const n = new Array<number>(m.places.length).fill(0);
      for (const f of m.facts) n[f.p]!++;
      v.setPoints(m.places.map((p, i) => { const [x, y] = spotOf(p.lat, p.long); return { x, y, name: p.chain.split(", ")[0]!, all: n[i]!, n: n[i]!, ...(p.rough && { rough: true }) }; }));
      if (!at) { const near = nearest(m, chain); if (near.length) v.fit(false, near, 0.85); }
    }).catch((e) => setError(errorText(e)));
    return () => { live = false; v.destroy(); };
    // only once: what is picked is kept in the view
  }, []);
  return (
    <Dialog title={t("Where is {name}?", { name })} wide saveLabel={t("Put it here")} onClose={onClose} onSave={() => { if (!spot) throw new Error(t("Click the map where it is.")); return onPick(spot, rough); }}>
      <p className="muted">{t("{chain}. Click the map where it is; drag to move, scroll to zoom. The dots are other places in your tree.", { chain })}</p>
      <div className="map-pick"><div className="chart" ref={host} role="application" aria-label={t("Map: click where the place is")} />
        <div className="map-zoom"><button type="button" onClick={() => view.current?.zoomBy(1.6)} aria-label={t("Zoom in")}>+</button><button type="button" onClick={() => view.current?.zoomBy(1 / 1.6)} aria-label={t("Zoom out")}>−</button></div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="map-picked">
        <span>{spot ? `${spot.lat}, ${spot.long}` : t("No spot picked yet")}</span>
        {roughly && <label className="rm-check"><input type="checkbox" checked={rough} onChange={(e) => setRough(e.target.checked)} />{" "}{t("Only roughly here")}</label>}
      </div>
    </Dialog>
  );
}

/** Places on the map that lie in the same area, the smallest area that has any. */
function nearest(m: MapFacts, chain: string): number[] {
  const parts = chain.split(", ");
  for (let i = 1; i < parts.length; i++) {
    const area = parts.slice(i).join(", "), hits = m.places.flatMap((p, k) => (p.chain === area || p.chain.endsWith(`, ${area}`) ? [k] : []));
    if (hits.length) return hits;
  }
  return [];
}
