// An in-memory GitHub server for the triage tests: just enough of the issues REST API, recording every
// request. All data is synthetic.

export const REPOSITORY = "synthetic/forge";
export const GITHUB_TOKEN = "synthetic-github-token-for-tests";

function json(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export function createFakeGithub() {
  const calls = [];
  const issues = [];
  const comments = new Map();

  function addIssue({
    number = issues.length + 1,
    title = "Synthetic issue",
    body = "",
    labels = [],
    state = "open",
    login = "synthetic-reporter",
    created_at,
  } = {}) {
    const issue = {
      number,
      title,
      body,
      state,
      user: { login },
      labels: labels.map((name) => ({ name })),
      ...(created_at ? { created_at } : {}),
    };
    issues.push(issue);
    comments.set(number, []);
    return issue;
  }

  const find = (number) => issues.find((issue) => issue.number === Number(number));

  async function fetchImpl(url, init = {}) {
    const method = init.method ?? "GET";
    const parsed = new URL(url);
    const pathname = parsed.pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: pathname, query: parsed.search, body, headers: init.headers });
    const route = `${method} ${pathname}`;
    const base = `/repos/${REPOSITORY}`;
    let match;

    if (route === `GET ${base}/issues`) {
      const label = parsed.searchParams.get("labels");
      const state = parsed.searchParams.get("state") ?? "open";
      const list = issues.filter(
        (issue) =>
          (!label || issue.labels.some((candidate) => candidate.name === label)) &&
          (state === "all" || issue.state === state),
      );
      return json(200, structuredClone(list));
    }
    if (route === `POST ${base}/issues`) {
      const issue = addIssue({
        title: body.title,
        body: body.body,
        labels: body.labels ?? [],
        login: "github-actions[bot]",
      });
      return json(201, structuredClone(issue));
    }
    if ((match = new RegExp(`^PATCH ${base}/issues/(\\d+)$`).exec(route))) {
      const issue = find(match[1]);
      if (!issue) return json(404, { message: "Not Found" });
      Object.assign(issue, body);
      return json(200, structuredClone(issue));
    }
    if ((match = new RegExp(`^GET ${base}/issues/(\\d+)$`).exec(route))) {
      const issue = find(match[1]);
      return issue ? json(200, structuredClone(issue)) : json(404, { message: "Not Found" });
    }
    if ((match = new RegExp(`^POST ${base}/issues/(\\d+)/comments$`).exec(route))) {
      const comment = { id: calls.length, body: body.body, user: { login: "github-actions[bot]" } };
      comments.get(Number(match[1])).push(comment);
      return json(201, comment);
    }
    if ((match = new RegExp(`^POST ${base}/issues/(\\d+)/labels$`).exec(route))) {
      const issue = find(match[1]);
      for (const name of body.labels) {
        if (!issue.labels.some((label) => label.name === name)) issue.labels.push({ name });
      }
      return json(200, issue.labels);
    }
    if ((match = new RegExp(`^DELETE ${base}/issues/(\\d+)/labels/(.+)$`).exec(route))) {
      const issue = find(match[1]);
      const name = decodeURIComponent(match[2]);
      if (!issue.labels.some((label) => label.name === name)) return json(404, { message: "Label does not exist" });
      issue.labels = issue.labels.filter((label) => label.name !== name);
      return json(200, issue.labels);
    }
    return json(404, { message: `No fake route for ${route}` });
  }

  const writes = () => calls.filter((call) => call.method !== "GET");
  return { fetchImpl, calls, writes, issues, comments, addIssue, find };
}

export { json as fakeResponse };
