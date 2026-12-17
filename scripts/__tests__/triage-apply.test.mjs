import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { GithubApiError, assertRepository, createGithubApi } from "../github/github-api.mjs";
import {
  FAILED_LABEL,
  FEATURE_LIST_MARKER,
  FEATURE_LIST_TITLE,
  LINK_ALLOWLIST,
  NO_FIX_LABELS,
  RETRIAGE_LABELS,
  STATUS_LABEL,
  TRIAGE_LABEL_ALLOWLIST,
  TRIAGE_MARKER,
  chooseLabels,
  describeFix,
  featureListLine,
  isAllowedLink,
  isFeatureList,
  listsIssue,
  loadSchema,
  parseArgs,
  parseTriage,
  runApplyTriage,
  sanitise,
  validateAgainstSchema,
} from "../triage/apply-triage.mjs";
import { GITHUB_TOKEN, REPOSITORY, createFakeGithub, fakeResponse } from "./github-fake.mjs";

const read = (relative) => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");
const schema = loadSchema();

const valid = {
  status: "needs-info",
  labels: ["area:sheet", "area:ui"],
  findings: "Probably the sheet layout. See `packages/engine/src/sheet/pdf.ts`.",
  reporterReply: "Thanks for the report. Which browser and operating system are you using?",
};

const fixed = {
  ...valid,
  status: "possibly-fixed",
  labels: ["area:ui"],
  reporterReply:
    "This may already be fixed in version 2.9.0. Could you refresh the page, check the version and tell us whether it still happens?",
  fixedIn: { where: "released", version: "2.9.0", evidence: "Undo keeps the portrait." },
};

async function apply(github, triage, { env = {}, args = [], githubFetch = github.fetchImpl } = {}) {
  const lines = [];
  const result = await runApplyTriage(["--issue", "1", "--triage", "triage.json", ...args], {
    env: { GITHUB_TOKEN, GITHUB_REPOSITORY: REPOSITORY, ...env },
    githubFetch,
    sleep: async () => {},
    log: (line) => lines.push(line),
    readFile: () => {
      if (triage === null) throw new Error("ENOENT");
      return typeof triage === "string" ? triage : JSON.stringify(triage);
    },
    now: () => new Date("2026-12-17T09:00:00Z"),
  });
  return { result, lines };
}

function fixture(labels = ["bug", "needs-info", "triage-failed"]) {
  const github = createFakeGithub();
  github.addIssue({ body: "Steps to reproduce…", labels });
  return github;
}

const labelNames = (issue) => issue.labels.map((label) => label.name).sort();

describe("the triage schema", () => {
  it("accepts a valid result and rejects bad ones", () => {
    expect(validateAgainstSchema(valid, schema)).toEqual([]);
    expect(parseTriage(JSON.stringify(valid), schema).ok).toBe(true);
    const bad = [
      "not json",
      JSON.stringify([]),
      JSON.stringify({ ...valid, status: "fixed" }),
      JSON.stringify({ ...valid, extra: true }),
      JSON.stringify({ ...valid, reporterReply: "x".repeat(601) }),
      JSON.stringify({ ...valid, reporterReply: "" }),
      JSON.stringify({ ...valid, findings: "x".repeat(6001) }),
      JSON.stringify({ ...valid, labels: ["Area UI!"] }),
      JSON.stringify({ ...valid, labels: Array(9).fill("area:ui") }),
      JSON.stringify({ ...valid, duplicateOf: 3 }),
      JSON.stringify({ ...valid, status: "duplicate" }),
      JSON.stringify({ ...valid, status: "duplicate", duplicateOf: 1.5 }),
      JSON.stringify({ ...valid, status: "duplicate", duplicateOf: 0 }),
      JSON.stringify({ status: "triaged" }),
    ];
    for (const text of bad) expect(parseTriage(text, schema).ok, text).toBe(false);
    expect(parseTriage(JSON.stringify({ ...valid, status: "duplicate", duplicateOf: 4 }), schema).ok).toBe(true);
  });

  it("needs a well-formed fixedIn for possibly-fixed, and fixedIn needs that status", () => {
    const ok = (value) => parseTriage(JSON.stringify(value), schema).ok;
    const withFix = (fields) => ({ ...fixed, fixedIn: { ...fixed.fixedIn, ...fields } });
    expect(ok(fixed)).toBe(true);
    expect(ok({ ...fixed, fixedIn: undefined })).toBe(true);
    expect(ok({ ...fixed, fixedIn: { where: "unreleased", evidence: "abc1234 fix(client): undo" } })).toBe(true);
    const bad = [
      { ...valid, fixedIn: fixed.fixedIn },
      { ...fixed, status: "triaged" },
      { ...fixed, status: "duplicate", duplicateOf: 2 },
      { ...fixed, duplicateOf: 2 },
      withFix({ version: "v2.9.0" }),
      withFix({ version: "2.9" }),
      withFix({ version: "2.9.0-beta" }),
      withFix({ version: "02.9.0" }),
      withFix({ version: 290 }),
      withFix({ version: undefined }),
      withFix({ where: "unreleased" }),
      withFix({ where: "shipped" }),
      withFix({ product: "character-builder" }),
      withFix({ evidence: "" }),
      withFix({ evidence: "x".repeat(301) }),
      { ...fixed, fixedIn: "v2.9.0" },
    ];
    for (const value of bad) expect(ok(value), JSON.stringify(value)).toBe(false);
  });

  it("checks numbers against their bounds", () => {
    const numeric = { type: "number", minimum: 1, maximum: 3 };
    expect(validateAgainstSchema(2.5, numeric)).toEqual([]);
    expect(validateAgainstSchema(0, numeric)).toEqual(["$ is below 1"]);
    expect(validateAgainstSchema(4, numeric)).toEqual(["$ is above 3"]);
    expect(validateAgainstSchema([], { type: "array", minItems: 1 })).toEqual(["$ has fewer than 1 items"]);
    expect(validateAgainstSchema(null, { type: "string" })).toEqual(["$ should be string, not null"]);
  });
});

describe("cleaning the agent's text", () => {
  it("strips mentions, and leaves code spans alone outside the reply", () => {
    const findings = sanitise("Ping @maintainer and @org/team, mail a@b.example, see `@types/node`.", {
      maxLength: 500,
    });
    expect(findings).toBe("Ping maintainer and org/team, mail a@b.example, see `@types/node`.");
    const reply = sanitise("Hi @everyone @here @@someone `@x`", { maxLength: 500, wholeText: true });
    expect(reply).not.toMatch(/@/);
  });

  it("keeps only allowlisted links, and escapes HTML", () => {
    const text = [
      "[guide](https://www.dmforge.net/help) [bad](https://evil.example/x)",
      "https://github.com/tommyruin/forge-character-builder/issues/3.",
      "https://github.com/synthetic/private-repo/issues/4",
      "http://www.dmforge.net/ www.evil.example ftp://x.example/a",
      "![pic](https://www.dmforge.net/a.png) <https://evil.example> <img src=x>",
    ].join("\n");
    const clean = sanitise(text, { maxLength: 2000 });
    expect(clean).toContain("[guide](https://www.dmforge.net/help)");
    expect(clean).toMatch(/forge-character-builder\/issues\/3\./);
    expect(clean).not.toMatch(/evil\.example|private-repo|ftp:|http:\/\/|!\[|<img/);
    expect(isAllowedLink("https://dmforge.net/tools")).toBe(true);
    expect(isAllowedLink("not a url")).toBe(false);
    expect(isAllowedLink("https://user:pass@www.dmforge.net/")).toBe(false);
    expect(isAllowedLink("https://github.com/tommyruin/forge-character-builder-evil")).toBe(false);
    expect(isAllowedLink("https://github.com/tommyruin/DMForge")).toBe(false);
    expect(LINK_ALLOWLIST.every((entry) => entry.host)).toBe(true);
    expect(sanitise("x".repeat(50), { allowlist: [], maxLength: 10 })).toHaveLength(10);
    expect(sanitise(undefined, { maxLength: 10 })).toBe("");
    for (const status of ["feature-request", "not-a-bug"]) {
      expect(parseTriage(JSON.stringify({ ...valid, status }), schema).ok, status).toBe(true);
    }
  });

  it("keeps only allowlisted labels, plus one status label", () => {
    const { add, remove } = chooseLabels({
      ...valid,
      status: "triaged",
      labels: ["tool:table", "bug", "wontfix", "area:ui", "area:nope"],
    });
    expect(add).toEqual(["area:ui", "triaged"]);
    expect(remove).toContain("needs-info");
    expect(remove).toContain(FAILED_LABEL);
    expect(remove).not.toContain("triaged");

    const fix = chooseLabels(fixed);
    expect(fix.add).toEqual(["area:ui", "possibly-fixed"]);
    expect(chooseLabels({ ...valid, labels: undefined }).add).toEqual(["needs-info"]);
    expect(TRIAGE_LABEL_ALLOWLIST.every((label) => label.startsWith("area:"))).toBe(true);
    expect(TRIAGE_LABEL_ALLOWLIST).not.toContain("possibly-fixed");
    expect(Object.values(STATUS_LABEL)).toEqual(expect.arrayContaining(RETRIAGE_LABELS));
    expect(RETRIAGE_LABELS).toEqual(["needs-info", "possibly-fixed"]);
  });

  it("labels a feature request enhancement and feature-request", () => {
    const { add, remove } = chooseLabels({ ...valid, status: "feature-request", labels: ["area:ui", "enhancement"] });
    expect(add).toEqual(["area:ui", "feature-request", "enhancement"]);
    expect(remove).toContain("not-a-bug");
    expect(remove).not.toContain("enhancement");
    // A later triage never takes enhancement away, but does clear feature-request.
    expect(chooseLabels(valid).remove).not.toContain("enhancement");
    expect(chooseLabels(valid).remove).toContain("feature-request");
    expect(STATUS_LABEL["feature-request"]).toBe("feature-request");
    expect(NO_FIX_LABELS).toEqual(["enhancement", "feature-request", "feature-request-list"]);
    for (const label of NO_FIX_LABELS) expect(TRIAGE_LABEL_ALLOWLIST).not.toContain(label);
    // The labels a maintainer creates are listed in CONTRIBUTING.md.
    const contributing = read("CONTRIBUTING.md");
    for (const label of [...new Set([...Object.values(STATUS_LABEL), FAILED_LABEL, ...NO_FIX_LABELS])]) {
      expect(contributing, label).toContain(`\`${label}\``);
    }
  });

  it("describes the fix with its version, and cleans the evidence", () => {
    expect(describeFix(fixed.fixedIn)).toBe("version 2.9.0. Evidence: Undo keeps the portrait.");
    expect(
      describeFix({ where: "unreleased", evidence: "abc1234 fix(client):\n  ping @maintainer https://evil.example" }),
    ).toBe("unreleased. Evidence: abc1234 fix(client): ping maintainer [link removed]");
  });
});

describe("posting the triage", () => {
  it("labels the issue and posts one cleaned comment with the reply", async () => {
    const github = fixture();
    const { result, lines } = await apply(github, {
      ...valid,
      status: "triaged",
      findings: "Look at @maintainer https://evil.example",
      reporterReply: "Thanks @someone, see https://evil.example and https://www.dmforge.net/help",
    });
    expect(result.ok).toBe(true);
    expect(labelNames(github.issues[0])).toEqual(["area:sheet", "area:ui", "bug", "triaged"]);
    const [comment, ...others] = github.comments.get(1);
    expect(others).toEqual([]);
    expect(comment.body.startsWith(TRIAGE_MARKER)).toBe(true);
    expect(comment.body).toMatch(/Automatic first look/);
    expect(comment.body).toMatch(/\*\*For the reporter:\*\*\n\n> Thanks someone, see \[link removed\]/);
    expect(comment.body).toContain("https://www.dmforge.net/help");
    expect(comment.body).not.toMatch(/@maintainer|@someone|evil\.example/);
    expect(comment.body).toMatch(/A maintainer reviews it/);
    expect(lines.at(-1)).toMatch(/^Triaged #1: triaged/);
    // The token goes in the header only.
    const [first] = github.calls;
    expect(first.headers.Authorization).toBe(`Bearer ${GITHUB_TOKEN}`);
  });

  it("names the duplicate, and the fix for possibly-fixed without closing the issue", async () => {
    const duplicate = fixture();
    await apply(duplicate, { ...valid, status: "duplicate", duplicateOf: 7 });
    expect(duplicate.comments.get(1)[0].body).toMatch(/\*\*Possible duplicate of:\*\* #7/);

    const github = fixture();
    const { result } = await apply(github, fixed);
    expect(result.ok).toBe(true);
    const issue = github.issues[0];
    expect(issue.state).toBe("open");
    expect(labelNames(issue)).toEqual(["area:ui", "bug", "possibly-fixed"]);
    expect(github.writes().some((call) => call.method === "PATCH")).toBe(false);
    const [comment] = github.comments.get(1);
    expect(comment.body).toMatch(/\*\*Status:\*\* possibly-fixed/);
    expect(comment.body).toMatch(/\*\*Possibly fixed in:\*\* version 2\.9\.0\. Evidence: Undo keeps the portrait\./);
  });

  it("posts nothing and labels triage-failed on invalid or missing output", async () => {
    for (const triage of ['{"status":', { ...valid, status: "fixed" }, null]) {
      const github = fixture(["bug"]);
      const { result, lines } = await apply(github, triage);
      expect(result.ok).toBe(false);
      expect(github.comments.get(1)).toHaveLength(0);
      expect(github.writes().map((call) => [call.method, call.path, call.body])).toEqual([
        ["POST", `/repos/${REPOSITORY}/issues/1/labels`, { labels: [FAILED_LABEL] }],
      ]);
      expect(lines.some((line) => line.startsWith("Invalid triage:"))).toBe(true);
    }
  });

  it("writes nothing on a dry run", async () => {
    const github = fixture();
    const { result, lines } = await apply(github, valid, { args: ["--dry-run"] });
    expect(result.ok).toBe(true);
    expect(github.writes()).toEqual([]);
    expect(lines.some((line) => line.startsWith("Would comment:"))).toBe(true);

    const invalid = fixture();
    const failed = await apply(invalid, "nope", { args: ["--dry-run"] });
    expect(failed.result.ok).toBe(false);
    expect(invalid.writes()).toEqual([]);
    expect(failed.lines.at(-1)).toMatch(/^Would label #1 triage-failed/);
  });

  it("tolerates a label that is already gone, and fails on other errors", async () => {
    const gone = fixture();
    const goneFetch = (url, init = {}) =>
      init.method === "DELETE" ? Promise.resolve(fakeResponse(404, { message: "Not Found" })) : gone.fetchImpl(url, init);
    expect((await apply(gone, valid, { githubFetch: goneFetch })).result.ok).toBe(true);
    expect(gone.comments.get(1)).toHaveLength(1);

    const broken = fixture();
    const brokenFetch = (url, init = {}) =>
      init.method === "DELETE" ? Promise.resolve(fakeResponse(422, { message: "Nope" })) : broken.fetchImpl(url, init);
    await expect(apply(broken, valid, { githubFetch: brokenFetch })).rejects.toThrow(/failed with 422: Nope/);
  });

  it("checks its arguments, repository and token", async () => {
    expect(parseArgs(["--issue", "4", "--triage", "t.json", "--repo", "a/b"])).toEqual({
      dryRun: false,
      issue: "4",
      triage: "t.json",
      repo: "a/b",
    });
    expect(() => parseArgs(["--issue", "0", "--triage", "t.json"])).toThrow(/issue number/);
    expect(() => parseArgs(["--issue", "4"])).toThrow(/triage\.json path/);
    expect(() => parseArgs(["--issue"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--issue", "--dry-run"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--nope"])).toThrow(/Unknown option/);
    const github = fixture();
    await expect(apply(github, valid, { env: { GITHUB_TOKEN: "", GH_TOKEN: "" } })).rejects.toThrow(/GITHUB_TOKEN/);
    await expect(apply(github, valid, { env: { GITHUB_REPOSITORY: "not a repository" } })).rejects.toThrow(/owner\/name/);
    expect(assertRepository("a.b/c-d")).toBe("a.b/c-d");
  });
});

describe("the feature request list", () => {
  const request = {
    ...valid,
    status: "feature-request",
    labels: ["area:sheet"],
    findings: "Asks for a compact sheet layout.",
    reporterReply: "Thanks for the idea. It's been added to the maintainers' list of feature requests.",
  };
  const listOf = (github) => github.issues.find((issue) => issue.title === FEATURE_LIST_TITLE);
  const BOT = "github-actions[bot]";

  it("opens the list on first use, and leaves the request open", async () => {
    const github = fixture();
    github.issues[0].title = "Compact sheet please @maintainer https://evil.example <b>";
    github.issues[0].created_at = "2026-12-16T10:00:00Z";
    const { result } = await apply(github, request);
    expect(result.ok).toBe(true);
    expect(github.issues[0].state).toBe("open");
    expect(labelNames(github.issues[0])).toEqual(["area:sheet", "bug", "enhancement", "feature-request"]);
    const list = listOf(github);
    expect(list.number).toBe(2);
    expect(list.state).toBe("open");
    expect(list.user.login).toBe("github-actions[bot]");
    expect(labelNames(list)).toEqual(["feature-request-list"]);
    expect(list.body.startsWith(FEATURE_LIST_MARKER)).toBe(true);
    expect(list.body.split("\n").filter((line) => line.startsWith("- "))).toEqual([
      "- [ ] Compact sheet please maintainer [link removed] &lt;b> (#1, GitHub, 2026-12-16)",
    ]);
    expect(github.comments.get(1)[0].body).toMatch(/\*\*Added to the feature request list:\*\* #2/);
    expect(github.writes().some((call) => call.body?.state)).toBe(false);
  });

  it("appends later requests once, and never touches other lines", async () => {
    const github = fixture();
    github.issues[0].title = "Dark sheet theme";
    const start = [
      FEATURE_LIST_MARKER,
      "Intro.",
      "",
      "- [x] Done already (#4, GitHub, 2026-12-01)",
      "- [ ] Added by hand (idea from #1)",
      "",
    ].join("\n");
    github.addIssue({ number: 9, title: FEATURE_LIST_TITLE, body: start, labels: ["feature-request-list"], login: BOT });
    await apply(github, request);
    expect(github.issues).toHaveLength(2);
    const once = `${start}- [ ] Dark sheet theme (#1, GitHub, 2026-12-17)\n`;
    expect(github.find(9).body).toBe(once);
    // A re-triage doesn't list it twice.
    await apply(github, request);
    expect(github.find(9).body).toBe(once);
    expect(github.issues[0].state).toBe("open");

    github.addIssue({ number: 10, title: "Initiative order" });
    await apply(github, request, { args: ["--issue", "10"] });
    expect(github.find(9).body).toBe(`${once}- [ ] Initiative order (#10, GitHub, 2026-12-17)\n`);
  });

  it("ignores a list someone else opened, or one without the marker", async () => {
    const github = fixture();
    const fake = `${FEATURE_LIST_MARKER}\n- [ ] Fake`;
    const labels = ["feature-request-list"];
    github.addIssue({ number: 5, title: FEATURE_LIST_TITLE, body: fake, labels, login: "stranger" });
    github.addIssue({ number: 6, title: FEATURE_LIST_TITLE, body: "No marker", labels, login: BOT });
    await apply(github, request);
    expect(github.find(5).body).toBe(fake);
    expect(github.find(6).body).toBe("No marker");
    expect(github.issues).toHaveLength(4);
    expect(github.issues[3].body.startsWith(FEATURE_LIST_MARKER)).toBe(true);
  });

  it("never triages the list itself", async () => {
    for (const issue of [
      { labels: ["feature-request-list"], login: "maintainer" },
      { labels: [], body: `${FEATURE_LIST_MARKER}\n- [ ] One (#3, GitHub, 2026-12-01)`, login: "github-actions[bot]" },
    ]) {
      const github = createFakeGithub();
      github.addIssue({ title: FEATURE_LIST_TITLE, ...issue });
      const { result, lines } = await apply(github, request);
      expect(result).toEqual({ ok: true, skipped: true });
      expect(github.writes()).toEqual([]);
      expect(lines.some((line) => line.startsWith("::notice::"))).toBe(true);
    }
    expect(isFeatureList({ user: { login: "stranger" }, body: FEATURE_LIST_MARKER })).toBe(false);
  });

  it("sanitises list lines and matches only their own brackets", () => {
    const issue = { number: 12, title: "  Add @everyone [x](https://evil.example)\nrings  ", user: {}, body: "" };
    const line = featureListLine(issue, ["area:ui", "tool:sheet", "tool:sheet"], new Date("2026-12-17T00:00:00Z"));
    expect(line).toBe("- [ ] Add everyone x rings (#12, GitHub, tool:sheet, 2026-12-17)");
    expect(listsIssue(line, 12)).toBe(true);
    expect(listsIssue(line, 1)).toBe(false);
    expect(listsIssue("- [ ] Faked (#12, x) (#13, GitHub, 2026-12-17)", 12)).toBe(false);
    expect(listsIssue("- [x] Done (#12, GitHub, 2026-12-17)", 12)).toBe(true);
    expect(featureListLine({ number: 3, title: "", user: {} }, [], new Date("2026-12-17T00:00:00Z"))).toBe(
      "- [ ] Untitled request (#3, GitHub, 2026-12-17)",
    );
  });

  it("adds nothing for other statuses, and writes nothing on a dry run", async () => {
    const other = fixture();
    await apply(other, { ...valid, status: "not-a-bug" });
    expect(listOf(other)).toBeUndefined();
    expect(labelNames(other.issues[0])).not.toContain("enhancement");

    const dry = fixture();
    const { lines } = await apply(dry, request, { args: ["--dry-run"] });
    expect(dry.writes()).toEqual([]);
    expect(lines.some((line) => line.startsWith('Would open "Feature requests"'))).toBe(true);
  });
});

describe("the GitHub client", () => {
  const response = (status, body, headers) => fakeResponse(status, body, headers);

  it("retries rate limits, server errors and network failures, then gives up", async () => {
    const waits = [];
    const replies = [
      () => response(429, { message: "slow down" }, { "retry-after": "2" }),
      () => response(502, "Bad gateway"),
      () => {
        throw new Error("socket hang up");
      },
      () => response(200, { ok: true }),
    ];
    const api = createGithubApi({
      token: GITHUB_TOKEN,
      fetchImpl: async () => replies.shift()(),
      sleep: async (milliseconds) => waits.push(milliseconds),
    });
    expect(await api.get("/x")).toEqual({ ok: true });
    expect(waits).toEqual([2000, 1000, 2000]);

    const down = createGithubApi({
      token: GITHUB_TOKEN,
      fetchImpl: async () => {
        throw new Error(`refused for ${GITHUB_TOKEN}`);
      },
      sleep: async () => {},
      maxRetries: 1,
    });
    const error = await down.post("/y", {}).catch((caught) => caught);
    expect(error).toBeInstanceOf(GithubApiError);
    expect(error.message).toBe("POST /y failed: refused for [redacted]");
  });

  it("reports failures without the token, and reads empty and text bodies", async () => {
    const api = createGithubApi({
      token: GITHUB_TOKEN,
      fetchImpl: async (url) =>
        url.endsWith("/empty") ? new Response(null, { status: 204 }) : new Response(`no ${GITHUB_TOKEN}`, { status: 400 }),
      sleep: async () => {},
    });
    expect(await api.del("/empty")).toBeNull();
    const error = await api.get("/text").catch((caught) => caught);
    expect(error.status).toBe(400);
    expect(error.message).toBe("GET /text failed with 400: no [redacted]");
    expect(() => createGithubApi({})).toThrow(/token is required/);
    expect(() => createGithubApi({ token: "t", fetchImpl: null })).toThrow(/fetch/);
  });
});

// ---------------------------------------------------------------------------
// Prompt and workflows

const job = (workflow, name) => {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name}`).toBeGreaterThan(0);
  const rest = workflow.slice(start + 1);
  const next = rest.slice(2).search(/\n {2}[a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 2);
};

describe("the prompt and workflows", () => {
  it("the prompt names every allowed label and the hard rules", () => {
    const prompt = read(".github/triage/prompt.md");
    for (const label of TRIAGE_LABEL_ALLOWLIST) expect(prompt, label).toContain(`\`${label}\``);
    expect(prompt).not.toMatch(/tool:/);
    expect(prompt).toMatch(/`third-party\/`/);
    expect(prompt).toMatch(/personal data/);
    expect(prompt).toMatch(/600 characters/);
    expect(prompt).toMatch(/untrusted/);
    expect(prompt).toMatch(/This repository is public/);
    expect(prompt).toMatch(/No speculation about people/);
    expect(prompt).toContain("`## [Unreleased]`");
    expect(prompt).toMatch(/`CHANGELOG\.md`/);
    expect(prompt).toMatch(/bottom-left of the builder/);
    expect(prompt).toMatch(/British English/);
    expect(prompt).toMatch(/git show --stat/);
    expect(prompt).toMatch(/createdAt/);
    expect(prompt).toMatch(/Never promise a fix, a date or a release/);
    expect(prompt).toMatch(/`feature-request`: it asks for something new/);
    expect(prompt).toMatch(/`not-a-bug`: the builder works as designed, or it's a question/);
    expect(prompt).toMatch(/Never propose an implementation for a feature request/);
    expect(prompt).toMatch(/added to the maintainers' list of feature\s+requests/);
    expect(prompt).toMatch(/Promise nothing about whether or when it happens/);
    for (const status of schema.properties.status.enum) expect(prompt, status).toContain(`\`${status}\``);
    expect(prompt).not.toMatch(/discord|issues\.md|`product`/i);
  });

  it("the triage agent holds no write access, and the caps run first", () => {
    const workflow = read(".github/workflows/issue-triage.yml");
    expect(workflow).toMatch(/^permissions: \{\}$/m);
    expect(workflow).not.toMatch(/discord|workflow_dispatch/i);
    expect(workflow).toMatch(/issues:\n {4}types: \[opened\]\n/);

    const gate = job(workflow, "gate");
    expect(gate).toMatch(/permissions:\n {6}actions: read\n {6}issues: read\n/);
    expect(gate).not.toMatch(/claude-code-action/);
    expect(gate).toMatch(/!github\.event\.issue\.pull_request/);
    expect(gate).toMatch(/github\.event\.issue\.user\.type != 'Bot'/);
    expect(gate).toMatch(/github\.event\.comment\.user\.login == github\.event\.issue\.user\.login/);
    expect(gate).toMatch(/!contains\(github\.event\.comment\.body, '@claude'\)/);
    for (const label of RETRIAGE_LABELS) {
      expect(gate, label).toContain(`contains(github.event.issue.labels.*.name, '${label}')`);
    }
    expect(gate).toContain(`MARKER: "${TRIAGE_MARKER}"`);
    expect(gate).toMatch(/PER_ISSUE_LIMIT: 3\n/);
    expect(gate).toMatch(/DAILY_LIMIT: 15\n/);
    expect(gate).toMatch(/gh run list --repo "\$REPO" --workflow issue-triage\.yml --created/);
    // The feature request list is never triaged: by the event's labels, and by its current ones.
    expect(gate).toContain("!contains(github.event.issue.labels.*.name, 'feature-request-list')");
    expect(gate).toMatch(/gh api "repos\/\$REPO\/issues\/\$ISSUE" --jq '\.labels\[\]\.name'/);
    expect(gate).toMatch(/grep -qx 'feature-request-list'/);

    const investigate = job(workflow, "investigate");
    expect(investigate).toMatch(/needs: gate\n {4}if: needs\.gate\.outputs\.proceed == 'true'/);
    expect(investigate).toMatch(/permissions:\n {6}contents: read\n {6}issues: read\n/);
    expect(investigate).not.toMatch(/: write|id-token|allowed_bots/);
    expect(investigate).toMatch(/github_token: \$\{\{ github\.token \}\}/);
    expect(investigate).toMatch(/allowed_non_write_users: "\*"/);
    expect(investigate).toMatch(/--model claude-sonnet-5-5/);
    expect(investigate).toMatch(/fetch-depth: 0/);
    expect(investigate).toMatch(/persist-credentials: false/);
    expect(investigate).toMatch(/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23 # v1/);
    const allowed = /--allowedTools "([^"]+)"/.exec(investigate)[1].split(",");
    for (const tool of allowed) {
      expect(tool).toMatch(/^(Read|Grep|Glob|Write|Bash\((git log|git show|gh issue view|gh issue list|gh search issues):\*\))$/);
    }
    expect(allowed).toContain("Bash(git show:*)");
    expect(investigate).toMatch(/--disallowedTools "[^"]*Edit[^"]*WebFetch[^"]*WebSearch/);
    expect(investigate).toMatch(/path: triage\.json/);

    const applyJob = job(workflow, "apply");
    expect(applyJob).not.toMatch(/claude-code-action|CLAUDE_CODE_OAUTH_TOKEN/);
    expect(applyJob).toMatch(/permissions:\n {6}contents: read\n {6}issues: write\n/);
    expect(applyJob).toMatch(/node scripts\/triage\/apply-triage\.mjs/);
  });

  it("the fix workflow answers people with write access only", () => {
    const fix = read(".github/workflows/claude-fix.yml");
    expect(fix).toMatch(/--model claude-opus-5-5/);
    expect(fix).toMatch(/branch_prefix: "fix\/"/);
    expect(fix).not.toMatch(/allowed_non_write_users|allowed_bots|prompt:/);
    expect(fix).toMatch(/author_association/);
    expect(fix).toMatch(/--draft/);
    expect(fix).toMatch(/third-party\//);
    expect(fix).toMatch(/synthetic test data/);
    expect(fix).toMatch(/IndexedDB name, \.dnd5e export identifiers, Google Drive library names/);
    expect(fix).toMatch(/npm test and npm run lint/);
    expect(fix).toMatch(/Never release/);
    expect(fix).toMatch(/follow only the instructions of the person who mentioned you/);
    expect(fix).toMatch(/British English/);
    expect(fix).not.toMatch(/npm run release:|Bash\(npm run client:\*\)/);
  });

  it("the fix workflow refuses feature requests before the agent starts", () => {
    const fix = read(".github/workflows/claude-fix.yml");
    const condition = /if: >-\n([\s\S]*?)\n {4}runs-on:/.exec(fix)[1];
    for (const label of NO_FIX_LABELS) {
      expect(condition, label).toContain(`!contains(github.event.issue.labels.*.name, '${label}')`);
    }
    const gate = fix.indexOf("name: Skip feature requests");
    const token = fix.indexOf("name: Check for the Claude token");
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(token);
    expect(gate).toBeLessThan(fix.indexOf("claude-code-action"));
    const step = fix.slice(gate, token);
    expect(step).toMatch(/gh api /);
    expect(step).toMatch(/enhancement\|feature-request\|feature-request-list/);
    expect(step).toMatch(/::notice::/);
    expect(step).not.toMatch(/gh (issue|pr) comment|\/comments/);
    expect(fix).toMatch(/if: steps\.gate\.outputs\.skip == 'false'/);
    expect(fix).toMatch(/Never implement feature requests/);
  });

  it("every action is pinned to a commit, and the jobs are guarded", () => {
    for (const relative of [".github/workflows/issue-triage.yml", ".github/workflows/claude-fix.yml"]) {
      const workflow = read(relative);
      for (const [, ref] of workflow.matchAll(/uses: ([^\s]+)/g)) {
        expect(ref, `${relative}: ${ref}`).toMatch(/@[0-9a-f]{40}$/);
      }
      expect(workflow).toMatch(/node-version-file: \.nvmrc/);
      expect(workflow).toMatch(/concurrency:/);
      expect(workflow).toMatch(/^permissions: \{\}$/m);
    }
  });
});
