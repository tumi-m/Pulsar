import { unstable_cache } from "next/cache";
import { getLiveFeed } from "./feed";

/** The most a page sends to the browser is seven hundred (app/page.tsx), and Next keeps nothing over two megabytes. */
const MOST = 800;

/**
 * The live feed as the pages use it: made once in five minutes for everybody,
 * and handed out as it is while the next one is being made. It takes seconds,
 * and the page of a record that only the feed has asks for all of it.
 */
export const keptFeed = unstable_cache(async () => (await getLiveFeed()).slice(0, MOST), ["live-feed", "1"], { revalidate: 300 });
