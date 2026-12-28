import { treeUrl } from "./tree-address";
import { useState } from "react";
import type { Sex } from "@atavus/model";

export interface AvatarPerson { id: string; sex: Sex; photo?: string; name?: string; given?: string; surname?: string }

/** Card photo URL; the photo key makes the URL change when the photo does. */
export const personPhotoUrl = (p: { id: string; photo?: string }, size = 128) =>
  p.photo ? treeUrl(`/api/persons/${encodeURIComponent(p.id)}/photo?size=${size}&m=${p.photo}`) : undefined;

function initialsOf(p: AvatarPerson) {
  if (p.given !== undefined || p.surname !== undefined) return ((p.given?.[0] ?? "") + (p.surname?.[0] ?? "")).toUpperCase() || "?";
  const parts = (p.name ?? "").split(/\s+/).filter((w) => w && w !== "(no");
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase() || "?";
}

/** Round photo, or initials on the person's colour. */
export function Avatar({ person, size = 28, onClick }: { person: AvatarPerson; size?: number; onClick?: () => void }) {
  const [failed, setFailed] = useState(false);
  const url = personPhotoUrl(person, size > 48 ? 256 : size > 28 ? 128 : 64);
  return (
    <span className={`avatar ${person.sex}${onClick ? " clickable" : ""}`} style={{ width: size, height: size, fontSize: Math.max(12, size * 0.36) }} onClick={onClick}>
      {url && !failed ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : size < 26 ? initialsOf(person)[0] : initialsOf(person)}
    </span>
  );
}
