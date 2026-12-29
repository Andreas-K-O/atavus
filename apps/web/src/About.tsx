// Settings › About Atavus: whose it is, the licence, where the code is, and the privacy policy.

import type { ReactNode } from "react";
import { t } from "@atavus/model";
import { version } from "../../../package.json";
import { ToolPage } from "./Menus";
import { DONATE } from "./donate";
import { rich } from "./words";

/** Where people get the source code. For a changed version that others use, the licence asks for the code of that one: put its address here. */
const SOURCE = "https://github.com/Andreas-K-O/atavus";
const PRIVACY = `${SOURCE}/blob/main/docs/PRIVACY.md`; // not shown
const LICENCE = "https://www.gnu.org/licenses/agpl-3.0.html";

export function AboutPage({ onClose }: { onClose: () => void }) {
  const link = (href: string) => (s: ReactNode) => <a href={href} target="_blank" rel="noopener noreferrer">{s}</a>;
  return (
    <ToolPage name="about-page" label={t("About Atavus")} onClose={onClose}>
      <div className="about">
      <p>{t("Atavus is free. You can use it for anything, change it, and give it to others.")}</p>
      <p>{rich("It is under the <a>GNU Affero General Public License</a>, version 3 or later. Anyone who passes on a changed version, or lets others use one, must share its code in the same way and give it another name.", { a: link(LICENCE) })}</p>
      <p>{t("The licence is about the program only. Your trees, photos and reports are yours.")}</p>
      <p>{t("It comes without any guarantee, as far as the law allows.")}</p>
      <p><a className="button" href={SOURCE} target="_blank" rel="noopener noreferrer">{t("Get the source code")}</a> <a className="button" href={PRIVACY} target="_blank" rel="noopener noreferrer">{t("Privacy policy")}</a></p>
      {DONATE && <p>{t("If you like Atavus, you can give a small amount. It is voluntary, and everything works the same without.")}<br /><a className="button about-give" href={DONATE} target="_blank" rel="noopener noreferrer">{t("Donate…")}</a> <span className="muted small">{t("Opens a page in your browser")}</span></p>}
      <p className="muted small">{t("Version {version}", { version })}</p>
      <p className="muted small">© 2026 Andreas</p>{/* not shown */}
      </div>
    </ToolPage>
  );
}
