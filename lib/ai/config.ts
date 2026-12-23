/**
 * Pulsar — which model, where. The one place every AI feature reads it from.
 *
 * Pulsar talks to DeepSeek through Ollama: Ollama Cloud in production
 * (OLLAMA_BASE_URL=https://ollama.com + OLLAMA_API_KEY), or a local Ollama in
 * development. DeepSeek-V4.1-Flash-1214 is the default: its 1214 release
 * added parallel tool calling, which the quest agent uses to gather its
 * catalogue lookups in one or two rounds instead of one per lookup.
 *
 * Server-only: the key must never reach the browser. Nothing here is
 * NEXT_PUBLIC_, and client components must not import this module.
 */

/** DeepSeek-V4.1-Flash-1214 on Ollama Cloud (`ollama run deepseek-v4.1-flash:1214-cloud`). */
export const DEFAULT_MODEL = "deepseek-v4.1-flash:1214-cloud";

export interface AiConfig {
  baseUrl: string;
  model: string;
  apiKey: string | undefined;
}

/** Read at call time, not import time, so tests and scripts can set env first. */
export function aiConfig(): AiConfig {
  const cfg = {
    baseUrl: (process.env.OLLAMA_BASE_URL ?? "").trim().replace(/\/$/, ""),
    model: (process.env.OLLAMA_MODEL ?? "").trim() || DEFAULT_MODEL,
    apiKey: process.env.OLLAMA_API_KEY?.trim() || undefined,
  };
  return { ...cfg, model: inUse(cfg) };
}

const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url);

/**
 * True when a model can actually be called: a base URL, plus a key unless it
 * is a local Ollama (which needs none).
 */
export function aiConfigured(cfg: AiConfig = aiConfig()): boolean {
  if (!cfg.baseUrl) return false;
  return Boolean(cfg.apiKey) || isLocal(cfg.baseUrl);
}

/**
 * Ollama Cloud retires its models, and answers every question put to a retired
 * one with a 404 or a 410. A setting that names one would switch the whole site
 * off until somebody noticed, so the current model stands in for it: straight
 * away for one known to have gone, and otherwise from the first refusal
 * (`post` in ./ollama).
 */
const RETIRED = /^(library\/)?deepseek-v4-flash(?![\w.])/i;
/** Asked in this order. The second has no date in its name, so it outlives the first. */
export const STANDBYS = [DEFAULT_MODEL, "deepseek-v4.1-flash:cloud"];
const gone = new Set<string>();

const onCloud = (cfg: AiConfig): boolean => {
  try {
    return /(^|\.)ollama\.com$/i.test(new URL(cfg.baseUrl).hostname);
  } catch {
    return false; // not a URL: the request itself will say so
  }
};
/** As Ollama Cloud lists it: see modelName. */
const listed = (model: string) => model.replace(/[:-]cloud$/i, "");
const isGone = (model: string) => RETIRED.test(model) || gone.has(listed(model));

/** The model that is really asked: the one that was set, unless it has been retired. */
function inUse(cfg: AiConfig): string {
  if (!onCloud(cfg) || !isGone(cfg.model)) return cfg.model;
  return STANDBYS.find((m) => !isGone(m)) ?? DEFAULT_MODEL;
}

/** What to ask instead of one the host says it hasn't got. Nothing, for a local Ollama: that is for its owner to know. */
export const insteadOf = (model: string, cfg: AiConfig): string[] =>
  onCloud(cfg) ? [...new Set([cfg.model, ...STANDBYS].filter((m) => !isGone(m)).map(listed))].filter((m) => m !== model) : [];

/** The host hasn't got this one, and has another: nobody asks for it again. */
export function retire(model: string): void {
  if (!gone.has(model)) console.warn(`[ai] The host has retired ${model}. Take OLLAMA_MODEL out of the settings, or name a current one.`);
  gone.add(model);
}
/** Tests only. */
export const _forgetGone = () => gone.clear();

/**
 * The model's name as this host knows it. A `-cloud` tag tells a local Ollama
 * to run the model on Ollama Cloud; Ollama Cloud itself lists the same model
 * without it (docs.ollama.com/cloud), and answers 404 to the tagged name.
 */
export function modelName(cfg: AiConfig): string {
  const model = inUse(cfg);
  return onCloud(cfg) ? listed(model) : model;
}
