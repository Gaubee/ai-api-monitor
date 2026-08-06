// The /v1/responses probe request body + URL builder, ported from the Native
// SDK version. No byte ceremony — plain JSON.stringify.

/// Build the JSON request body for /v1/responses. Minimizes cost/latency:
/// max_output_tokens:1 caps the response to a single token; reasoning.effort:
/// "minimal" asks reasoning models to skip thinking.
export function buildRequestBody(model: string): string {
  return JSON.stringify({
    model,
    input: "ping",
    stream: false,
    max_output_tokens: 1,
    reasoning: { effort: "minimal" },
  });
}

/// Build the /v1/responses URL from a base URL. Trims a trailing slash so
/// `https://x/v1` and `https://x/v1/` behave identically.
export function responsesUrl(baseUrl: string): string {
  const trimmed = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  return `${trimmed}/responses`;
}

/// Always-on fetch options envelope (caller adds the auth header).
export const PROBE_TIMEOUT_MS = 30_000;
export const PROBE_HEADERS: Record<string, string> = {
  "content-type": "application/json",
};

export function authHeader(apiKey: string): Record<string, string> {
  return apiKey.length > 0 ? { authorization: `Bearer ${apiKey}` } : {};
}
