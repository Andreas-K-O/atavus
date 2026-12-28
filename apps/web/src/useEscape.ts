import { useEffect, useRef } from "react";

/** Esc does this, unless a dialog is open (that closes itself). */
export function useEscape(act: () => void) {
  const now = useRef(act);
  now.current = act;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dialog")) now.current(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
}
