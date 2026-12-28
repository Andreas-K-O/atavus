import "./renamed"; // first: the others read what it carries over
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyAppearance, loadAppearance } from "./appearance"; // themes and fonts
import "@atavus/treeview/tree.css";
import "./app.css";
import "./chart.css";
import { App } from "./App";
import { Feel, loadFeel } from "./Feel";
import { Gate } from "./Login";
import { loadLanguage } from "./language";
import { Working } from "./Working";

// before the first paint, so there is no flash of the wrong theme
void applyAppearance(loadAppearance(), false);
loadFeel();

await loadLanguage();
createRoot(document.getElementById("root")!).render(<StrictMode><Gate><App /><Working /><Feel /></Gate></StrictMode>);
