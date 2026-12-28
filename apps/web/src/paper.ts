// The paper someone uses: what they chose last, else what is usual where they are.

import { PAPERS, type PaperId } from "@atavus/layout/paper";

export const PAPER_KEY = "atavus.paper";
export const usualPaper = (): PaperId => { const was = localStorage.getItem(PAPER_KEY); return PAPERS.find((p) => p.id === was)?.id ?? (/-(US|CA|MX|PH|CO|CL|VE)\b/i.test(navigator.language) ? "letter" : "a4"); };
