// Appearance: theme (colours and shapes), fonts, text size and movement, chosen per browser.
// Each theme is a token file in ./themes, each font choice a block in
// fonts.css; both are picked with a data attribute on <html>.

import { msg } from "@atavus/model";
import "./themes/archive.css";
import "./themes/night.css";
import "./fonts.css";
// the font files ship with the app (all SIL Open Font License)
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/inter/wght-italic.css";
import "@fontsource-variable/inter-tight/wght.css";
import "@fontsource-variable/inter-tight/wght-italic.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "@fontsource-variable/source-sans-3/wght.css";
import "@fontsource-variable/fraunces/wght.css";
import "@fontsource-variable/fraunces/wght-italic.css";
import "@fontsource-variable/literata/wght.css";
import "@fontsource-variable/literata/wght-italic.css";
import "@fontsource-variable/figtree/wght.css";
import "@fontsource/ibm-plex-serif/400.css";
import "@fontsource/ibm-plex-serif/400-italic.css";
import "@fontsource/ibm-plex-serif/600.css";
import "@fontsource/ibm-plex-serif/600-italic.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans-condensed/400.css";
import "@fontsource/ibm-plex-sans-condensed/600.css";

export const THEMES = [
  { id: "archive", label: msg("Archive", "look"), hint: msg("Light, like paper and ink") },
  { id: "night", label: msg("Night", "look"), hint: msg("Dark") },
] as const;

export const FONTS = [
  { id: "inter", label: msg("Inter Tight + Inter"), hint: msg("Modern and clean") },
  { id: "source", label: msg("Source Serif + Source Sans"), hint: msg("Serif headings, plain text") },
  { id: "fraunces", label: msg("Fraunces + Inter"), hint: msg("Warm headings, plain text") },
  { id: "plex", label: msg("IBM Plex"), hint: msg("Records office; narrow names in the tree") },
  { id: "literata", label: msg("Literata + Figtree"), hint: msg("Soft and friendly") },
  { id: "classic", label: msg("Classic", "look"), hint: msg("The first look: Palatino and Segoe UI") },
] as const;

/** `scale`: --text-size in fonts.css. */
export const SIZES = [
  { id: "normal", label: msg("Normal", "look"), hint: msg("Most on the screen"), scale: 1 },
  { id: "large", label: msg("Large", "look"), hint: msg("15% larger"), scale: 1.15 },
  { id: "larger", label: msg("Larger"), hint: msg("30% larger"), scale: 1.3 },
] as const;

export const MOTIONS = [
  { id: "auto", label: msg("As my computer"), hint: msg("Follows its setting for animations") },
  { id: "on", label: msg("On", "look"), hint: msg("The view glides and slides") },
  { id: "off", label: msg("Off", "look"), hint: msg("Everything is there at once") },
] as const;

export interface Appearance { theme: string; font: string; size: string; motion: string }
const KEY = "atavus.appearance";
const DEFAULT: Appearance = { theme: "archive", font: "inter", size: "normal", motion: "auto" };

export function loadAppearance(): Appearance {
  try {
    const a = { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    if (!THEMES.some((t) => t.id === a.theme)) a.theme = DEFAULT.theme;
    if (!FONTS.some((f) => f.id === a.font)) a.font = DEFAULT.font;
    if (!SIZES.some((s) => s.id === a.size)) a.size = DEFAULT.size;
    if (!MOTIONS.some((m) => m.id === a.motion)) a.motion = DEFAULT.motion;
    return a;
  } catch { return { ...DEFAULT }; }
}

/** The computer asks for less motion. Windows does so over remote desktop. */
export const asksStill = matchMedia("(prefers-reduced-motion: reduce)");
let motion = DEFAULT.motion;
const applyMotion = () => { document.documentElement.dataset.still = motion === "off" || (motion === "auto" && asksStill.matches) ? "yes" : "no"; };
asksStill.addEventListener("change", applyMotion);

/** Put the choice on <html> (and save it). Resolves once the fonts it needs have loaded. */
export async function applyAppearance(a: Appearance, save = true) {
  document.documentElement.dataset.theme = a.theme;
  document.documentElement.dataset.font = a.font;
  document.documentElement.dataset.size = a.size;
  motion = a.motion;
  applyMotion();
  if (save) try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* private mode */ }
  const cs = getComputedStyle(document.documentElement);
  const fams = ["--font-head", "--font-text", "--font-card"].map((v) => cs.getPropertyValue(v).trim());
  await Promise.all(fams.flatMap((f) => ["400", "600"].map((w) => document.fonts.load(`${w} 16px ${f}`).catch(() => [])))).catch(() => {});
}
