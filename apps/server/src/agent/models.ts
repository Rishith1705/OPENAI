import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { env } from "../env.ts";
import type { NamedModel } from "./turn.ts";

export function configuredModels(): NamedModel[] {
  if (!env.GEMINI_API_KEY) return [];
  const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
  return env.GEMINI_MODELS.split(",").map((name) => name.trim()).filter(Boolean).map((name) => ({ name, model: google(name) }));
}
