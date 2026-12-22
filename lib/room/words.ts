/** What the page says about each scene. Kept apart from the scenes, so the words don't wait for three.js. */
import type { ActName } from "./index";

export interface Words {
  id: ActName;
  /** On its key. */
  name: string;
  title: string;
  says: string;
  /** What a hand does here. */
  hint: string;
  /** …and once the player is open. */
  open?: string;
}

export const ACTS: readonly Words[] = [
  { id: "current", name: "Player", title: "Inside the player", says: "Every drum sets off a surge a second and a half early. It climbs through switches, numbers and sound to the core, and pushes the speaker. The electrons go back round. Only the music gets out.", hint: "Tap the player to look inside", open: "Tap the player to shut it" },
  { id: "groove", name: "Groove", title: "Down in the groove", says: "These walls are cut from the song that's on. What's coming toward the needle is what you're about to hear.", hint: "Drag to look around" },
  { id: "sand", name: "Sand", title: "Sand on a singing plate", says: "The song shakes the plate, and every grain hops until it lands somewhere still. Higher notes draw finer figures.", hint: "Tap for the next figure" },
  { id: "fourth", name: "4D", title: "A record in four dimensions", says: "Circles covering a ball in four dimensions, all the same size, each linked through every other. What you see is the shadow they cast in ours.", hint: "Drag to turn it through the fourth dimension" },
];
export const isAct = (v: string | null): v is ActName => ACTS.some((a) => a.id === v);
