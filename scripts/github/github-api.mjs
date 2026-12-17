/**
 * A small GitHub REST client over the built-in fetch, for the issue triage. It retries rate limits and
 * transient server errors a bounded number of times, and its errors never carry the token, so they are
 * safe to print in a CI log. Node built-ins only.
 */

export const GITHUB_API_BASE = "https://api.github.com";
const USER_AGENT = "forge-character-builder-scripts";
const DEFAULT_MAX_RETRIES = 3;
const MAX_RETRY_WAIT_SECONDS = 60;

export class GithubApiError extends Error {
  constructor(message, { status = null, method, path } = {}) {
    super(message);
    this.name = "GithubApiError";
    this.status = status;
    this.method = method;
    this.path = path;
  }
}

async function readBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Checks an owner/name repository slug before it goes into a path. */
export function assertRepository(repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) {
    throw new Error(`Expected a repository as owner/name, received "${repository}".`);
  }
  return repository;
}

/**
 * Creates a client bound to one token. `fetchImpl` and `sleep` are injectable so tests can run against a
 * fake server without waiting.
 */
export function createGithubApi({
  token,
  fetchImpl = globalThis.fetch,
  sleep = defaultSleep,
  baseUrl = GITHUB_API_BASE,
  maxRetries = DEFAULT_MAX_RETRIES,
} = {}) {
  if (!token) throw new Error("A GitHub token is required.");
  if (typeof fetchImpl !== "function") throw new Error("No fetch implementation is available.");

  const redact = (text) => String(text).split(token).join("[redacted]");

  async function request(method, path, body) {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (error) {
        if (attempt < maxRetries) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new GithubApiError(redact(`${method} ${path} failed: ${error?.message ?? "network error"}`), {
          method,
          path,
        });
      }

      const payload = await readBody(response);
      if (response.ok) return payload;

      // Primary and secondary rate limits answer 429 or 403 with retry-after.
      const retryAfter = Number(response.headers?.get?.("retry-after"));
      if (
        (response.status === 429 || response.status === 403) &&
        Number.isFinite(retryAfter) &&
        retryAfter > 0 &&
        retryAfter <= MAX_RETRY_WAIT_SECONDS &&
        attempt < maxRetries
      ) {
        await sleep(retryAfter * 1000);
        continue;
      }
      if (response.status >= 500 && attempt < maxRetries) {
        await sleep(500 * 2 ** attempt);
        continue;
      }

      const detail =
        typeof payload === "object" ? (payload?.message ?? "") : String(payload ?? "").slice(0, 200);
      throw new GithubApiError(
        redact(`${method} ${path} failed with ${response.status}${detail ? `: ${detail}` : ""}`),
        { status: response.status, method, path },
      );
    }
  }

  return {
    request,
    get: (path) => request("GET", path),
    post: (path, body = {}) => request("POST", path, body),
    patch: (path, body = {}) => request("PATCH", path, body),
    del: (path) => request("DELETE", path),
  };
}
