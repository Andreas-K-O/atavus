// What is marked private: a small word where it shows, and the choice in the forms.

import type { ReactNode } from "react";
import { msg, say, t } from "@atavus/model";

const WHO = msg("Only shown to those who can edit the tree");
export const PrivateTag = ({ on }: { on?: boolean }) => (on ? <span className="tag-quiet private" title={say(WHO)}>{t("private")}</span> : null);

/** What it means, for the forms. */
export const privateHint = () => `${say(WHO)}. ${t("Others don't see that anything is left out.")}`;

/** The choice on one line of a list. */
export const PrivateBox = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) => <label className="check" title={say(WHO)}><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> {t("Private")}</label>;

export function PrivateCheck({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children?: ReactNode }) {
  return (
    <div className="private-check">
      <label className="check"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> {t("Private")}</label>
      <span className="muted small">{children ?? privateHint()}</span>
    </div>
  );
}
