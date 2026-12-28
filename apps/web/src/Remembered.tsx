// What was said about files from relatives, kept for the next one from them:
// see it, forget it, and choose which one a file goes with.

import { useEffect, useState } from "react";
import { count as n, t, tn } from "@atavus/model";
import { api, errorText, type AsideFile, type AsideKept } from "./api";
import { Dialog } from "./editors";
import { locale } from "./words";

export const dayOf = (at: string) => new Date(at).toLocaleDateString(locale(), { dateStyle: "medium" });
const about = (m: AsideKept) => [
  m.same > 0 && tn(m.same, "{n} said to be someone here or brought in", "{n} said to be someone here or brought in"), m.not > 0 && tn(m.not, "{n} answer that they are not the same", "{n} answers that they are not the same"),
  m.left > 0 && tn(m.left, "{n} person left out", "{n} people left out"), m.mine > 0 && tn(m.mine, "{n} fact where yours was kept", "{n} facts where yours was kept"),
].filter(Boolean).join(", ") || t("no answers");

/** `file`: the one beside the tree, to choose for. */
export function RememberedDialog({ file, onClose, onChange }: { file?: AsideFile; onClose: () => void; onChange: (now?: AsideFile) => void }) {
  const [l, setL] = useState<AsideKept[]>(), [error, setError] = useState<string>(), [id, setId] = useState(file?.since?.id ?? ""), [asked, setAsked] = useState<string>();
  const load = () => api.asideRemembered().then(setL, (e) => setError(errorText(e)));
  useEffect(() => void load(), []);
  const forget = async (m: AsideKept) => {
    setError(undefined);
    try { await api.asideForget(m.id); if (id === m.id) setId(""); setAsked(undefined); await load(); onChange(file && ((await api.aside()) ?? undefined)); } catch (e) { setError(errorText(e)); }
  };
  return (
    <Dialog title={t("Remembered from relatives")} saveLabel={t("Use")} readOnly={!file || !l?.length || id === (file.since?.id ?? "")} onClose={onClose} onSave={async () => onChange(await api.asideUse(file!.at, id || null))}>
      <p>{file ? t("Which earlier file is this one a newer version of? What you said about that one is used here, and only what is new since is listed.") : t("What you said about these, for when a newer file comes from the same relative. It is known again by the people in it.")}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!l ? !error && <div className="spinner" /> : !l.length ? <p className="muted">{t("Nothing is remembered.")}</p> : (
        <ul className="as-kept">
          {file && <li><label><input type="radio" name="as-kept" checked={!id} onChange={() => setId("")} /><strong>{t("None of them")}</strong></label></li>}
          {l.map((m) => {
            const text = <span><strong>{m.file || t("A file")}</strong><span className="muted small">{t("Read on {date}", { date: dayOf(m.at) })}, {tn(m.people, "{n} person", "{n} people")}. {about(m)}.</span></span>;
            return (
              <li key={m.id}>
                {file ? <label><input type="radio" name="as-kept" checked={id === m.id} onChange={() => setId(m.id)} />{text}</label> : text}
                {asked === m.id ? <button type="button" className="danger" onClick={() => void forget(m)}>{t("Forget for good")}</button> : <button type="button" onClick={() => setAsked(m.id)}>{t("Forget…")}</button>}
              </li>
            );
          })}
        </ul>
      )}
      {!!l?.length && <p className="muted small">{t("Forgetting changes nobody in the tree. The next file from them is then compared as if it were the first.")}</p>}
    </Dialog>
  );
}
