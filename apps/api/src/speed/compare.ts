/** Name of a thing → how many units of work it takes (speed.ts). */
export type Units = Record<string, number>;
/** Clearly slower: half as long again, and not just a hair in something that takes no time at all. */
export const slower = (was: number | undefined, units: number, ms: number) => was !== undefined && units > was * 1.5 && ms * (1 - was / units) > 2;
