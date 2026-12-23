import { aiConfig, aiConfigured, modelName, type AiConfig } from "./config";
import { isRecord, post } from "./ollama";

/**
 * What the configured model can do. Ollama lists it (`capabilities` in
 * POST /api/show), so a site running another model offers only what that one
 * has; when Ollama won't say, the name does.
 */

export interface ModelCan {
  name: string;
  picture: boolean;
  deep: boolean;
}

/** "deepseek-v4.1-flash:1214-cloud" → "DeepSeek V4.1 Flash". */
export function plainName(model: string): string {
  return model
    .replace(/^.*\//, "")
    .replace(/:.*$/, "")
    .split(/[-_]+/)
    .filter((w) => w && w !== "cloud")
    .map((w) => (/^deepseek$/i.test(w) ? "DeepSeek" : /^v\d/i.test(w) ? w.toUpperCase() : /^gpt|^oss$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

const byName = (model: string) => ({ picture: /deepseek-v4\.1|gemma-?[34]|llava|vision|-vl|qwen.*vl|pixtral/i.test(model), deep: /deepseek|qwen-?3|gpt-oss|thinking|magistral/i.test(model) });

let known: { key: string; at: number; can: ModelCan } | null = null;
const KEEP_MS = 3_600_000;

/** Null when there is no model here. */
export async function modelCan(cfg: AiConfig = aiConfig(), now = Date.now()): Promise<ModelCan | null> {
  if (!aiConfigured(cfg)) return null;
  const keyFor = () => `${cfg.baseUrl} ${modelName(cfg)}`;
  if (known?.key === keyFor() && now - known.at < KEEP_MS) return known.can;
  let body: unknown = null;
  try {
    const res = await post(cfg, "/api/show", { model: modelName(cfg) }, AbortSignal.timeout(4_000));
    if (res.ok) body = await res.json();
  } catch {
    /* the name will do */
  }
  // Read after asking: the host may just have said that the one that was set has gone.
  const model = modelName(cfg);
  const said = isRecord(body) && Array.isArray(body.capabilities) ? body.capabilities : null;
  const can: ModelCan = { name: plainName(model), ...(said ? { picture: said.includes("vision"), deep: said.includes("thinking") } : byName(model)) };
  // A guess is asked about again soon.
  known = { key: keyFor(), at: said ? now : now - KEEP_MS + 300_000, can };
  return can;
}

export const _forgetModel = () => void (known = null);
