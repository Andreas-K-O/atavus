"""Compares a tree with the Gramps file it was imported from, record by record.

    python scripts/check-gramps-import.py <file.gpkg|file.gramps> <tree folder> [--ids]

For development. It reads both by itself and shares no code with the importer,
so that a mistake there shows up here. Everything in the file must be found in
the tree and the other way round; what this script does not know is listed as
such. Prints counts only, never names; --ids adds the Gramps ids of some of the
records that differ. When the tree has been edited since, differences in records
that were edited are counted apart. The tree is only read.
"""
import collections, gzip, hashlib, json, os, re, sqlite3, sys, tarfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

args = [a for a in sys.argv[1:] if not a.startswith("--")]
SHOW_IDS = "--ids" in sys.argv
if len(args) != 2: sys.exit(__doc__)
FILE, TREE = args
unknown = collections.Counter()   # in the file, not known here
unknown_db = collections.Counter()  # in the tree, not known here

# ---------------------------------------------------------------- the file

def unzip(b): return gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b
packed = {}  # path -> md5
def read_file():
    if open(FILE, "rb").read(2) == b"\x1f\x8b":
        try:
            xml = None
            with tarfile.open(FILE, "r:gz") as tf:
                for m in tf:
                    if not m.isfile(): continue
                    b = tf.extractfile(m).read()
                    if m.name.split("/")[-1] == "data.gramps": xml = unzip(b)
                    else: packed[norm_path(m.name)] = hashlib.md5(b).hexdigest()
            return xml
        except tarfile.ReadError: pass
    return unzip(open(FILE, "rb").read())
def norm_path(p): return re.sub(r"^[a-z]:/", "", re.sub(r"^\.?/+", "", p.replace("\\", "/")), flags=re.I).lower()

root = ET.fromstring(read_file())
NS = root.tag.split("}")[0] + "}"
tag = lambda e: e.tag[len(NS):]
text = lambda e: e.text or ""

SECTION = dict(person="persons", family="families", event="events", placeobj="places", source="sources", citation="citations", note="notes", object="media", repository="repositories")
handles = {}  # handle -> (kind, gramps id)
records = []
for sec in root:
    if tag(sec) in ("header",): continue
    for r in sec:
        if tag(r) in SECTION: handles[r.get("handle")] = (SECTION[tag(r)], r.get("id")); records.append(r)
        else: unknown[f"{tag(sec)}/{tag(r)}"] += 1

def link(e, kind):
    k, i = handles.get(e.get("hlink"), (None, None))
    return i if k == kind else f"broken link to {kind}"

def know(e, attrs, path):
    for a in e.attrib:
        if a not in attrs: unknown[f"{path}@{a}"] += 1

def ymd(v):
    m = re.fullmatch(r"(-?\d+)(?:-(\d+))?(?:-(\d+))?", v or "")
    return tuple(int(x) if x and int(x) else None for x in m.groups()) if m else ("unreadable", v)
DATES = ("dateval", "daterange", "datespan", "datestr")
def date_of(e):
    t = tag(e)
    if t == "datestr": know(e, ("val",), t); return ("text", None, None, None, e.get("val"))
    know(e, ("val", "start", "stop", "type", "quality"), t)
    if t == "dateval": return (e.get("type") or "exact", ymd(e.get("val")), None, e.get("quality"), None)
    return ({"daterange": "between", "datespan": "fromTo"}[t], ymd(e.get("start")), ymd(e.get("stop")), e.get("quality"), None)

def raw_of(e): return (tag(e), text(e).strip(), tuple(sorted(e.attrib.items())), tuple(raw_of(c) for c in e))

class Facts(dict):
    """field -> list of values, in the order of the file"""
    def add(self, field, v): self.setdefault(field, []).append(v)

def shared(f, c, path):
    t = tag(c)
    if t == "noteref": know(c, ("hlink",), path); f.add("notes", link(c, "notes"))
    elif t == "citationref": know(c, ("hlink",), path); f.add("citations", link(c, "citations"))
    elif t == "objref":
        know(c, ("hlink",), path); region = None
        for x in c:
            if tag(x) == "region": region = tuple(float(x.get(k)) for k in ("corner1_x", "corner1_y", "corner2_x", "corner2_y"))
            else: unknown[f"{path}/objref/{tag(x)}"] += 1
        f.add("photos", (link(c, "media"), region))
    elif t in ("attribute", "srcattribute"):
        know(c, ("type", "value"), path)
        for x in c: unknown[f"{path}/attribute/{tag(x)}"] += 1
        f.add("attributes", (c.get("type"), c.get("value")))
    else: return False
    return True

def event_ref(c, path):
    know(c, ("hlink", "role"), path); at = []
    for x in c:
        if tag(x) == "attribute" and set(x.attrib) == {"type", "value"} and not len(x): at.append((x.get("type"), x.get("value")))
        else: unknown[f"{path}/eventref/{tag(x)}"] += 1
    return (link(c, "events"), c.get("role"), tuple(at))

def name_of(e):
    know(e, ("type", "alt"), "name"); n = dict(type=e.get("type"), surnames=[], date=None); main = None
    for c in e:
        t = tag(c)
        if t in ("first", "nick", "suffix", "call", "title", "group"): n[t] = text(c)
        elif t == "surname":
            know(c, ("prim", "prefix"), "surname")
            if text(c).strip() or c.get("prefix"):
                n["surnames"].append((text(c), c.get("prefix")))
                if c.get("prim") != "0" and main is None: main = len(n["surnames"]) - 1
        elif t in DATES: n["date"] = date_of(c)
        else: unknown[f"name/{t}"] += 1
    return (n["type"], *[n.get(k) for k in ("first", "nick", "suffix", "call", "title", "group")], tuple(n["surnames"]), main if main is not None else 0, n["date"])

want = collections.defaultdict(dict)  # kind -> id -> Facts
for r in records:
    k, f = SECTION[tag(r)], Facts()
    know(r, ("handle", "id", "change") + (("type",) if k in ("notes", "places") else ()), k)
    f.add("changed", int(r.get("change")))
    if k in ("notes", "places") and r.get("type") not in (None, "Unknown"): f.add("type", r.get("type"))
    for c in r:
        t = tag(c)
        if k == "persons" and t == "gender": f.add("sex", text(c))
        elif k == "persons" and t == "name": (f.add("other names", name_of(c)) if c.get("alt") == "1" else f.add("name", name_of(c)))
        elif t == "eventref": f.add("events", event_ref(c, k))
        elif k == "persons" and t in ("childof", "parentin"): know(c, ("hlink",), t); f.add(t, link(c, "families"))
        elif k == "families" and t == "rel": f.add("type", c.get("type"))
        elif k == "families" and t in ("father", "mother"): f.add(t, link(c, "persons"))
        elif k == "families" and t == "childref":
            know(c, ("hlink", "frel", "mrel"), t)
            for x in c: unknown[f"childref/{tag(x)}"] += 1
            f.add("children", (link(c, "persons"), c.get("frel") or "Birth", c.get("mrel") or "Birth"))
        elif k == "events" and t == "type": f.add("type", text(c))
        elif k == "events" and t == "place": f.add("place", link(c, "places"))
        elif k == "events" and t == "description": f.add("description", text(c))
        elif t in DATES: f.add("date", date_of(c))
        elif k == "places" and t == "pname": know(c, ("value",), t); f.add("name", c.get("value"))
        elif k == "places" and t == "ptitle": f.add("title", text(c))
        elif k == "places" and t == "location": f.add("raw", raw_of(c))
        elif k == "sources" and t in ("stitle", "sauthor", "spubinfo"): f.add(t, text(c))
        elif k == "citations" and t == "page": f.add("page", text(c))
        elif k == "citations" and t == "confidence": f.add("confidence", text(c))
        elif k == "citations" and t == "sourceref": f.add("source", link(c, "sources"))
        elif k == "notes" and t == "text": f.add("text", text(c))
        elif k == "notes" and t == "style": know(c, ("name", "value"), t); f.add("styles", (c.get("name"), c.get("value"), tuple((int(x.get("start")), int(x.get("end"))) for x in c)))
        elif k == "media" and t == "file":
            know(c, ("src", "mime", "checksum", "description"), t)
            for a in ("src", "mime", "checksum", "description"): f.add(a, c.get(a))
            if packed: f.add("file content", packed.get(norm_path(c.get("src"))))
        elif not shared(f, c, k): unknown[f"{k}/{t}"] += 1
    if r.get("id") in want[k]: unknown[f"{k}: the same id twice"] += 1
    want[k][r.get("id")] = f

# ---------------------------------------------------------------- the tree

db = sqlite3.connect(f"file:{os.path.join(TREE, 'tree.sqlite').replace(os.sep, '/')}?mode=ro", uri=True)
KINDS = list(want)
rows = {k: {i: json.loads(d) for i, d in db.execute(f"select id, data from {k}")} for k in set(KINDS) | {"repositories"}}
ref = {k: {i: d.get("ref") or f"(new {i})" for i, d in v.items()} for k, v in rows.items()}
def r_of(kind, i): return ref[kind].get(i, f"broken link to {kind}")

EVENT = {"adoption": "Adopted", "military": "Military Service", "divorce_filed": "Divorce Filing"}
title = lambda s: s.replace("_", " ").title()
NAME = {"birth": "Birth Name", "married": "Married Name", "aka": "Also Known As", None: "Unknown"}
FAMILY = {"civil": "Civil Union"}
REL = {None: "Birth", "step": "Stepchild"}

def d_date(d):
    if d is None: return None
    for k in d:
        if k not in ("mod", "start", "end", "text", "sort", "quality"): unknown_db[f"date.{k}"] += 1
    part = lambda p: p and ((-p["y"] if p.get("bc") else p.get("y")), p.get("m"), p.get("d"))
    if d["mod"] == "text": return ("text", None, None, None, d["text"])
    y, m, dd = part(d.get("start")) or part(d.get("end"))
    if d["sort"] != (y or 0) * 10000 + (m or 0) * 100 + (dd or 0): unknown_db["date sorted as another date"] += 1
    # "estimated" alone is kept as the kind of date, with Gramps' quality beside it
    mod = "exact" if d["mod"] in ("estimated", "calculated") and d.get("quality") == d["mod"] else d["mod"]
    return (mod, part(d.get("start")), part(d.get("end")), d.get("quality"), None)
def d_raw(r):
    at = tuple(sorted((c["tag"][1:], c["value"]) for c in r["children"] if c["tag"].startswith("@")))
    return (r["tag"], r["value"].strip(), at, tuple(d_raw(c) for c in r["children"] if not c["tag"].startswith("@")))
def d_event(e):
    for k in e:
        if k not in ("eventId", "role", "customRole", "age", "attributes"): unknown_db[f"eventRef.{k}"] += 1
    return (r_of("events", e["eventId"]), e.get("customRole") or title(e["role"]), tuple(([("Age", e["age"])] if "age" in e else []) + [(a["type"], a["value"]) for a in e.get("attributes", [])]))
def d_name(n):
    for k in n:
        if k not in ("type", "given", "nickname", "suffix", "call", "title", "group", "surnames", "date"): unknown_db[f"name.{k}"] += 1
    s = n["surnames"]; main = next((i for i, x in enumerate(s) if x.get("primary")), 0)
    return (NAME.get(n.get("type"), n.get("type")), n.get("given") or None, *[n.get(k) for k in ("nickname", "suffix", "call", "title", "group")], tuple((x["name"], x.get("prefix")) for x in s), main, d_date(n.get("date")))

place_ids = {}  # place -> the Gramps ids it stands for
for i, p in rows["places"].items(): place_ids[i] = ([p["ref"]] if "ref" in p else []) + [a["value"] for a in p.get("attributes", []) if a["type"] == "Merged Gramps ID"]
def chain(i, seen=()):
    p = rows["places"][i]; up = p["enclosedBy"]
    return [p["name"]] + (chain(up[0]["placeId"], (*seen, i)) if up and i not in seen else [])

have = collections.defaultdict(dict); extra = collections.Counter(); rowid = collections.defaultdict(dict)
child_of, parent_in = collections.defaultdict(list), collections.defaultdict(list)
for i, f in rows["families"].items():
    for c in f["children"]: child_of[c["personId"]].append(i)
    for x in {f.get("fatherId"), f.get("motherId")} - {None}: parent_in[x].append(i)

PLAIN = dict(places=(), persons=(), families=(), events=dict(description="description"), sources=dict(stitle="title", sauthor="author", spubinfo="pubInfo"), citations=dict(page="page"), notes=dict(text="text", type="type"), media=dict(src="originalPath", mime="mime", checksum="checksum", description="title"))
USED = dict(persons={"sex", "names", "eventRefs", "uid", "preferredParentFamilyId", "familyOrder"}, families={"fatherId", "motherId", "type", "children", "eventRefs", "uid"}, events={"type", "customType", "date", "placeId", "description", "cause", "agency"},
    places={"name", "type", "enclosedBy", "altNames"}, sources={"title", "author", "pubInfo", "repositoryRefs"}, citations={"sourceId", "page", "date", "confidence"}, notes={"text", "type", "styles"}, media={"path", "originalPath", "mime", "title", "date", "checksum"})
for k in KINDS:
    for i, d in rows[k].items():
        for x in d:
            if x not in USED[k] | {"id", "ref", "changed", "noteIds", "citationIds", "mediaRefs", "attributes", "raw"}: unknown_db[f"{k}.{x}"] += 1
        f = Facts()
        if "changed" in d: f.add("changed", int(datetime.fromisoformat(d["changed"][:19]).replace(tzinfo=timezone.utc).timestamp()))
        for a, b in dict(PLAIN[k]).items():
            if d.get(b) is not None: f.add(a, d[b])
        for x in d.get("noteIds", []): f.add("notes", r_of("notes", x))
        for x in d.get("citationIds", []): f.add("citations", r_of("citations", x))
        for x in d.get("mediaRefs", []):
            for y in x:
                if y not in ("mediaId", "region"): unknown_db[f"mediaRef.{y}"] += 1
            f.add("photos", (r_of("media", x["mediaId"]), tuple(map(float, x["region"])) if x.get("region") else None))
        if "uid" in d: f.add("attributes", ("_UID", d["uid"]))
        if d.get("cause") is not None: f.add("attributes", ("Cause", d["cause"]))
        if d.get("agency") is not None: f.add("attributes", ("Agency", d["agency"]))
        for a in d.get("attributes", []):
            if set(a) - {"type", "value"}: unknown_db["attribute with more"] += 1
            if not (k == "places" and a["type"] == "Merged Gramps ID"): f.add("attributes", (a["type"], a["value"]))
        for x in d.get("raw", []): f.add("raw", d_raw(x))
        if k in ("events", "citations", "media") and d.get("date"): f.add("date", d_date(d["date"]))
        for e in d.get("eventRefs", []): f.add("events", d_event(e))
        if k == "persons":
            f.add("sex", d["sex"])
            for j, n in enumerate(d["names"]): f.add("other names" if j else "name", d_name(n))
            for a, fams, first in (("childof", child_of[i], [d["preferredParentFamilyId"]] if d.get("preferredParentFamilyId") else []), ("parentin", parent_in[i], d.get("familyOrder", []))):
                for x in sorted(fams, key=lambda x: first.index(x) if x in first else 99): f.add(a, r_of("families", x))
        if k == "families":
            f.add("type", FAMILY.get(d["type"]) or title(d["type"]))
            for a in ("father", "mother"):
                if d.get(a + "Id"): f.add(a, r_of("persons", d[a + "Id"]))
            rel = lambda v: REL.get(v) or title(v)
            for c in d["children"]:
                if set(c) - {"personId", "fatherRel", "motherRel"}: unknown_db["child with more"] += 1
                f.add("children", (r_of("persons", c["personId"]), rel(c.get("fatherRel")), rel(c.get("motherRel"))))
        if k == "events":
            f.add("type", d.get("customType") or EVENT.get(d["type"]) or title(d["type"]))
            if d.get("placeId"): f.add("place", d["placeId"])
        if k == "citations":
            if d.get("sourceId"): f.add("source", r_of("sources", d["sourceId"]))
            f.add("confidence", str(d.get("confidence")))
        if k == "notes":
            for s in d.get("styles", []): f.add("styles", (s["name"], s.get("value"), tuple(map(tuple, s["ranges"]))))
        if k == "media" and packed:
            p = os.path.join(TREE, "media", d["path"]) if d.get("path") else None
            f.add("file content", hashlib.md5(open(p, "rb").read()).hexdigest() if p and os.path.exists(p) else None)
        if k == "places":
            ids = place_ids[i]
            if not ids: extra["places: only there because others lie in them"] += 1
            for g in ids: have[k][g] = f; rowid[k][g] = i
            continue
        key = d.get("ref") or f"(new {i})"
        have[k][key] = f; rowid[k][key] = i

# ---------------------------------------------------------------- comparing

# records touched by the user since the import
touched, removed = set(), set()
for (ops,) in db.execute("select ops from changes where undone = 0 order by seq"):
    for o in json.loads(ops):
        if o.get("before") and not o.get("after"): removed.add((o["c"], o["before"].get("ref")))
    touched |= set(re.findall(r'"([0-9a-f]{8}-[0-9a-f-]{27})"', ops))

ORDERLESS = {"attributes"}  # some of them live in fields of their own in the tree
squeeze = lambda s: re.sub(r"\s+", " ", s).strip().casefold()
def trimmed(v): return v.strip() if isinstance(v, str) else tuple(map(trimmed, v)) if isinstance(v, tuple) else v
empty = lambda v: v is None or v == "" or v == ()
found, small, ids = collections.Counter(), collections.Counter(), collections.defaultdict(list)
checked = 0
def differs(k, i, what, a=None, b=None):
    e = rowid[k].get(i); mine = e in touched if e else False
    key = f"{k}: {what}" + (" (edited since)" if mine else ""); found[key] += 1; ids[key].append(i)
for k in KINDS:
    for i in want[k].keys() - have[k].keys(): 
        if (k, i) in removed: extra[f"{k}: removed or merged in the app"] += 1
        else: differs(k, i, "in the file, not in the tree")
    for i in have[k].keys() - want[k].keys():
        if i.startswith("(new"): extra[f"{k}: made in the app"] += 1
        else: differs(k, i, "in the tree, not in the file")
    for i in want[k].keys() & have[k].keys():
        a, b = want[k][i], have[k][i]
        if k == "places":  # names: the parts together say what the file said; the last change of the merged ones
            c = chain(rowid[k][i]); checked += len(a)
            name = (a.get("name") or a.get("title") or [""])[0]
            parts = [p for p in re.split(r"\s*,\s*", name.strip()) if p]
            if parts != c:
                if squeeze(",".join(parts)) == squeeze(",".join(c)): small["places: differ in capitals or spaces from the one they were merged with"] += 1
                else: differs(k, i, "name")
            alt = [n["name"] for n in rows[k][rowid[k][i]].get("altNames", [])]
            if a.get("title") and squeeze(a["title"][0]) != squeeze(name) and a["title"][0].strip() not in alt: differs(k, i, "title")
            if a.get("type") and a["type"][0] != rows[k][rowid[k][i]].get("type"): differs(k, i, "type")
            for x in ("raw", "notes", "citations", "photos", "attributes"):
                if collections.Counter(a.get(x, [])) - collections.Counter(b.get(x, [])): differs(k, i, x)
            if a["changed"][0] > b["changed"][0]: differs(k, i, "changed")
            continue
        for x in a.keys() | b.keys():
            u, v = [y for y in a.get(x, []) if not empty(y)], [y for y in b.get(x, []) if not empty(y)]; checked += 1
            if k == "events" and x == "place":
                if len(u) != len(v) or any(p not in place_ids[q] for p, q in zip(u, v)): differs(k, i, x)
                continue
            if x in ORDERLESS: u, v = sorted(u, key=str), sorted(v, key=str)
            if u == v: continue
            # an empty text and none are the same to a person looking at it
            hush = lambda l: [tuple(None if empty(z) else z for z in y) if isinstance(y, tuple) else y for y in l]
            if hush(u) == hush(v): small[f"{k}: {x}: empty instead of nothing"] += 1
            elif [trimmed(y) for y in hush(u)] == [trimmed(y) for y in hush(v)]: small[f"{k}: {x}: spaces around it"] += 1
            elif sorted(u, key=str) == sorted(v, key=str): differs(k, i, f"{x}, only the order")
            else: differs(k, i, x)

print(f"In the file: " + ", ".join(f"{len(v):,} {k}" for k, v in want.items()))
print(f"In the tree: " + ", ".join(f"{len(rows[k]):,} {k}" for k in KINDS))
print(f"{checked:,} things compared; {len(packed):,} files in the package")
def show(head, c, none):
    print(f"\n{head}" if c else f"\n{none}")
    for a, n in sorted(c.items()): print(f"  {n:7,}  {a}" + (f"   {' '.join(ids[a][:6])}" if SHOW_IDS and ids.get(a) else ""))
show("DIFFERENT:", found, "No differences.")
show("Harmless:", small, "Nothing harmless either.")
show("On purpose:", extra, "Nothing added or removed.")
show("In the file, but not looked at by this script:", unknown, "Everything in the file was looked at.")
show("In the tree, but not looked at by this script:", unknown_db, "Everything in the tree was looked at.")
sys.exit(1 if any("edited since" not in k for k in found) else 0)
