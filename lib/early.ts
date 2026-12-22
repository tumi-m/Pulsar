/**
 * A press before the page is live.
 *
 * The server's HTML is on screen, Play and all, before React has attached to
 * it; on a slow phone that gap is a second or more, and a press in it did
 * nothing. This inline script (app/layout.tsx) keeps pressing the last button
 * nobody answered until React does.
 *
 * React says so itself: `<main>` and `<nav>` note every press that comes
 * through them (`answered`, an `onClickCapture`). Looking at the button instead
 * is not enough. React can reach a button, find that part of the page still
 * loading, and drop the press all the same.
 *
 * Given up after six seconds, when the button goes, or when another is pressed.
 */
export const EARLY_MS = 6000;
const AGAIN_MS = 60;

/** React has this press in hand. */
export const answered = () => {
  (window as Window & { __answered?: boolean }).__answered = true;
};

export const EARLY_SCRIPT =
  "(function(){var w=window,t,mine;" +
  'w.addEventListener("click",function(e){if(mine)return;clearInterval(t);' +
  // A button in a form would send it, and load the page again.
  'var n=0,b=e.target&&e.target.closest&&e.target.closest("main button,nav button");if(!b||b.form)return;' +
  "w.__answered=false;setTimeout(function(){if(w.__answered)return;t=setInterval(function(){" +
  `if(++n>${Math.round(EARLY_MS / AGAIN_MS)}||!b.isConnected||b.disabled)return clearInterval(t);` +
  `mine=true;b.click();mine=false;if(w.__answered)clearInterval(t)},${AGAIN_MS})},0)},true)})()`;
