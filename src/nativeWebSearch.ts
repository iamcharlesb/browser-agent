import type { ModelApi, ModelProvider } from "./runtimeConfig";

export type SearchContextSize = "low" | "medium" | "high";

/**
 * Provider adapter for server-side / native web search tools.
 * Add a new adapter entry to NATIVE_WEB_SEARCH_ADAPTERS to enable one-shot native
 * search for additional cloud providers without changing the agent runner loop.
 */
export interface NativeWebSearchAdapter {
  readonly id: string;
  supports(provider: ModelProvider, api: ModelApi): boolean;
  buildTool(searchContextSize: SearchContextSize): Record<string, unknown>;
  detectInvocation(output: ReadonlyArray<Record<string, unknown>>): boolean;
}

const openaiResponsesWebSearchAdapter: NativeWebSearchAdapter = {
  id: "openai-responses-web-search",
  supports: (provider, api) => provider === "openai" && api === "responses",
  buildTool: (searchContextSize) => ({
    type: "web_search_preview",
    search_context_size: searchContextSize
  }),
  detectInvocation: (output) => output.some((item) => item?.type === "web_search_call")
};

export const NATIVE_WEB_SEARCH_ADAPTERS: readonly NativeWebSearchAdapter[] = [
  openaiResponsesWebSearchAdapter
];

export function resolveSearchContextSize(raw = process.env.BROWSER_AGENT_SEARCH_CONTEXT_SIZE): SearchContextSize {
  const normalized = (raw || "").trim().toLowerCase();
  if (normalized === "low" || normalized === "medium" || normalized === "high") return normalized;
  return "medium";
}

/** Resolves the native web search adapter for a model provider/API, if supported. */
export function resolveNativeWebSearchAdapter(
  provider: ModelProvider,
  api: ModelApi
): NativeWebSearchAdapter | undefined {
  return NATIVE_WEB_SEARCH_ADAPTERS.find((adapter) => adapter.supports(provider, api));
}
