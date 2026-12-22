import Link from "next/link";
import "./door.css";

/** The home page's way into the listening room: a look at it, hanging in the same sky, and a few words. */
export function RoomDoor() {
  return (
    <section aria-labelledby="room" className="door">
      <picture>
        <source media="(max-width: 767px)" srcSet="/room/current-tall.webp" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/room/current-wide.webp" alt="" width={1600} height={1000} loading="lazy" decoding="async" className="door-view" />
      </picture>
      <div className="door-words">
        <h2 id="room" className="font-wide text-[30px] font-light leading-[1.06] tracking-[-0.035em] md:text-[44px]">
          Look inside the song
        </h2>
        <p className="mt-3 max-w-[36ch] text-[16px] leading-relaxed text-cream/90 [text-wrap:pretty] md:text-[17px]">
          Follow the electrons from the battery to the music. Then ride the groove, shake the sand, and turn a record in four dimensions.
        </p>
        <Link href="/listen" className="play-key press-key mt-6 inline-flex h-12 items-center px-6 text-[15px] font-semibold">
          Open the listening room
        </Link>
      </div>
    </section>
  );
}
