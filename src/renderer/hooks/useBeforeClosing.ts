import { useEffect, useRef } from "react";

/** Runs when the window closes or the app quits. React unmounts nothing then. */
export function useBeforeClosing(run: () => void): void {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const handleClosing = () => latest.current();
    window.addEventListener("beforeunload", handleClosing);
    return () => window.removeEventListener("beforeunload", handleClosing);
  }, []);
}
