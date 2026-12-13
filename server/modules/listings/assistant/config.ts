import { currentAppEnv, env, type AppEnv, type Env } from "../../../kernel";
import { listingIntakeEnabled } from "../intakeFlag";

/** How the listing assistant runs (SPEC §37 common rules): provider, model, limits and the cost cap. */
export interface AssistantConfig {
  provider: "anthropic" | "mock";
  model: string;
  apiKey: string | null;
  /** Extractions per lister per rolling 24 h. */
  dailyLimit: number;
  /** Monthly spend cap in USD; reaching it switches the assistant off until the next month. */
  monthlyCapUsd: number;
  priceInputPerMTok: number;
  priceOutputPerMTok: number;
}

type AssistantEnv = Pick<
  Env,
  "LISTING_ASSISTANT" | "LLM_API_KEY" | "LLM_PROVIDER" | "LLM_MODEL" | "LLM_MONTHLY_COST_CAP_USD" | "LLM_PRICE_INPUT_PER_MTOK" | "LLM_PRICE_OUTPUT_PER_MTOK" | "LISTING_ASSISTANT_DAILY_LIMIT"
>;

/**
 * The listing assistant (SPEC §37.3; listing intake phase 2, §37.3a). Until the flag registry (7f-flags) exists
 * this is the env switch `LISTING_ASSISTANT`: unset means on in development and off in staging and production.
 * It also needs the intake steps (it fills their fields) and an LLM: `LLM_API_KEY`, or in development only the
 * offline mock (`LLM_PROVIDER=mock`). Null = off: the wizard shows no assistant and its endpoint acts as absent.
 */
export function listingAssistantConfig(e: AssistantEnv = env, appEnv: AppEnv = currentAppEnv(), intake: boolean = listingIntakeEnabled()): AssistantConfig | null {
  if (!intake) return null;
  const on = e.LISTING_ASSISTANT !== undefined ? e.LISTING_ASSISTANT === "true" : appEnv === "development";
  if (!on) return null;
  const mock = e.LLM_PROVIDER === "mock" && appEnv === "development";
  if (!mock && !e.LLM_API_KEY) return null;
  return {
    provider: mock ? "mock" : "anthropic",
    model: mock ? "mock" : e.LLM_MODEL,
    apiKey: mock ? null : (e.LLM_API_KEY ?? null),
    dailyLimit: e.LISTING_ASSISTANT_DAILY_LIMIT,
    monthlyCapUsd: e.LLM_MONTHLY_COST_CAP_USD,
    priceInputPerMTok: e.LLM_PRICE_INPUT_PER_MTOK,
    priceOutputPerMTok: e.LLM_PRICE_OUTPUT_PER_MTOK,
  };
}
