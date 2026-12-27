import type { ComponentProps, MouseEvent } from "react";

/** Pressing a button here leaves the cursor in the text being written. */
function keepCursor(e: MouseEvent): void {
  // A menu can have a field, which does need it
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
}

/** The line of actions at the bottom of the page. */
export function Dock(props: ComponentProps<"footer">) {
  return <footer className="inbox-dock" onMouseDown={keepCursor} {...props} />;
}
