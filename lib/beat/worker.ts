/** The beats of a preview, worked out on a thread of their own (./score.ts). */
import { analyse, mono } from "./analyse";

const here = self as unknown as { onmessage: (e: MessageEvent<{ channels: Float32Array[]; rate: number }>) => void; postMessage: (score: unknown) => void };

here.onmessage = async ({ data }) => here.postMessage(await analyse(mono(data.channels, data.rate)));
