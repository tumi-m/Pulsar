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
  return {
    baseUrl: (process.env.OLLAMA_BASE_URL ?? "").trim().replace(/\/$/, ""),
    model: (process.env.OLLAMA_MODEL ?? "").trim() || DEFAULT_MODEL,
    apiKey: process.env.OLLAMA_API_KEY?.trim() || undefined,
  };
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
 * The model's name as this host knows it. A `-cloud` tag tells a local Ollama
 * to run the model on Ollama Cloud; Ollama Cloud itself lists the same model
 * without it (docs.ollama.com/cloud), and answers 404 to the tagged name.
 */
export function modelName(cfg: AiConfig): string {
  let host = "";
  try {
    host = new URL(cfg.baseUrl).hostname;
  } catch {
    /* not a URL: the request itself will say so */
  }
  return /(^|\.)ollama\.com$/i.test(host) ? cfg.model.replace(/[:-]cloud$/i, "") : cfg.model;
}
