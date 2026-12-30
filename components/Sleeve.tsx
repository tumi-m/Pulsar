import { memo, useId } from "react";
import { sleeveFor } from "@/lib/sleeve";
import "./sleeve.css";

interface SleeveProps {
  artist: string;
  title: string;
  genre?: string | null;
}

/** A record's own sleeve, printed for it when no cover can be found (lib/sleeve). */
export const Sleeve = memo(function Sleeve({ artist, title, genre }: SleeveProps) {
  const s = sleeveFor(artist, title, genre);
  const { ink } = s;
  // The same record can be on the page twice. Sharing ids, the copy you see would
  // take its colours from the other, and have none when that one is hidden.
  const mine = useId().replace(/\W/g, "");
  const art = s.art.includes("url(#") ? s.art.replace(/(id="|url\(#)/g, `$1${mine}`) : s.art;
  // A record named after whoever made it says so once.
  const own = artist.trim().toLowerCase() === title.trim().toLowerCase();
  return (
    <span
      role="img"
      aria-label={`${artist} — ${title}`}
      className="sleeve"
      data-words={s.words}
      data-setting={s.setting}
      style={{ background: ink.stock, color: ink.type }}
    >
      {s.picture && (
        <svg viewBox="0 0 1000 1000" className="sleeve-art" aria-hidden dangerouslySetInnerHTML={{ __html: art }} />
      )}
      {s.setting === "poster" ? (
        // The title is the picture: printed down the sleeve, an ink at a time.
        <span className="sleeve-poster" aria-hidden style={{ fontSize: `${s.size}cqw` }}>
          {Array.from({ length: s.prints }, (_, i) => [ink.type, ink.a, ink.c, ink.b][i % 4]).map((c, i) => (
            <span key={i} style={{ color: c }}>
              {title}
            </span>
          ))}
        </span>
      ) : (
        <span className="sleeve-title" aria-hidden style={{ fontSize: `${s.size}cqw` }}>
          {title}
        </span>
      )}
      {!own && (
        <span className="sleeve-artist" aria-hidden>
          {artist}
        </span>
      )}
      <span className="sleeve-mark" aria-hidden>
        {title.trim().charAt(0).toUpperCase()}
      </span>
    </span>
  );
});
