/**
 * How tall the player is, told to what stands on it and to what makes room for
 * it (app/globals.css, .on-bar and .page-foot), and to nothing else.
 *
 * A rule rather than a property on <html>: that is handed down to everything on
 * the page, and the whole wall is worked out again at the press of a play key.
 */
let sheet: HTMLStyleElement | null = null;
let said = 0;

export function sayBarHeight(px: number): void {
  if (px === said) return;
  said = px;
  if (!sheet?.isConnected) {
    sheet = document.createElement("style");
    sheet.id = "bar-height";
    document.head.append(sheet);
  }
  sheet.textContent = px ? `.on-bar,.page-foot{--bar-h:${px}px}html{scroll-padding-bottom:calc(var(--tabs) + ${px + 14}px)}` : "";
}
