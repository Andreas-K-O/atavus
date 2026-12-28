// Compare two tree folders person by person, matched by their source id (ref).
// Prints only counts of differences by kind: safe to share, no names.
//   pnpm --filter @atavus/store cli compare <tree A> <tree B>
import { buildIndex, graphFromTree, placeChain, surnameText, type Tree } from "@atavus/model";

export function compareTrees(A: Tree, B: Tree) {
  const byRef = (t: Tree) => new Map([...t.persons.values()].map((p) => [p.ref ?? p.id, p]));
  const ap = byRef(A), bp = byRef(B);
  const ag = graphFromTree(A), bg = graphFromTree(B);
  const aix = buildIndex(A), bix = buildIndex(B);
  const diff: Record<string, number> = {};
  const d = (k: string) => (diff[k] = (diff[k] ?? 0) + 1);
  const famRefs = (t: Tree, ids?: string[]) => (ids ?? []).map((f) => t.families.get(f)!.ref ?? f).join();
  const birthPlace = (t: Tree, p: { eventRefs: { eventId: string; role: string }[] }) =>
    placeChain(t, p.eventRefs.filter((r) => r.role === "primary").map((r) => t.events.get(r.eventId)!).find((e) => e.type === "birth")?.placeId).join(", ").toLowerCase();
  let matched = 0;
  for (const [ref, b] of bp) {
    const a = ap.get(ref);
    if (!a) { d("only in B"); continue; }
    matched++;
    const x = ag.persons.get(a.id)!, y = bg.persons.get(b.id)!;
    if (x.given !== y.given) d("given name");
    if (surnameText(a.names[0]!) !== surnameText(b.names[0]!)) d("surname text");
    else if (a.names[0]!.surnames.length !== b.names[0]!.surnames.length) d("surnames split differently");
    if (a.names.length !== b.names.length) d("number of names");
    if (x.sex !== y.sex) d("sex");
    if (x.birth !== y.birth) d("birth shown");
    if (x.death !== y.death) d("death shown");
    if (x.deceased !== y.deceased) d("deceased flag");
    if (a.eventRefs.length !== b.eventRefs.length) d("number of events");
    if (a.eventRefs.filter((r) => r.age).length !== b.eventRefs.filter((r) => r.age).length) d("ages at events");
    if (a.noteIds.length !== b.noteIds.length) d("number of notes");
    if (a.mediaRefs.length !== b.mediaRefs.length) d("number of photos");
    if (a.citationIds.length !== b.citationIds.length) d("number of citations");
    if ((a.attributes?.length ?? 0) !== (b.attributes?.length ?? 0)) d("number of attributes");
    if (a.uid !== b.uid) d("uid");
    if (famRefs(A, aix.parentFamilies.get(a.id)) !== famRefs(B, bix.parentFamilies.get(b.id))) d("parent families");
    if (famRefs(A, aix.partnerFamilies.get(a.id)) !== famRefs(B, bix.partnerFamilies.get(b.id))) d("partner families");
    if (birthPlace(A, a) !== birthPlace(B, b)) d("birth place");
  }
  for (const ref of ap.keys()) if (!bp.has(ref)) d("only in A");
  return { matched, differences: diff };
}
