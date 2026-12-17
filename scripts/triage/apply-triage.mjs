#!/usr/bin/env node
/**
 * The only step of the issue triage that posts anything. The triage agent reads the repository and
 * writes triage.json; it holds no write-capable GitHub token. This script checks that JSON against
 * .github/triage/triage.schema.json, keeps only allowlisted labels, strips mentions and links that
 * aren't allowlisted, caps lengths, and then labels the issue and posts one public comment with the
 * findings and the reply to the reporter. A feature request is also added to the "Feature requests"
 * tracking issue, which this script opens on first use; the request itself stays open, and nothing ever
 * implements it. On invalid or missing output it posts nothing and labels the issue triage-failed.
 *
 *   node scripts/triage/apply-triage.mjs --issue N --triage triage.json [--repo owner/name] [--dry-run]
 *
 * Env: GITHUB_TOKEN (or GH_TOKEN) and GITHUB_REPOSITORY. Node built-ins only.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assertRepository, createGithubApi } from "../github/github-api.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SCHEMA_PATH = path.join(repositoryRoot, ".github/triage/triage.schema.json");

/** Starts every triage comment; .github/workflows/issue-triage.yml counts them to cap re-runs. */
export const TRIAGE_MARKER = "<!-- fcb-triage -->";
export const FAILED_LABEL = "triage-failed";

/** The only labels the triage agent may ask for. */
export const TRIAGE_LABEL_ALLOWLIST = Object.freeze([
  "area:ui",
  "area:import-export",
  "area:storage",
  "area:rules",
  "area:sheet",
  "area:performance",
  "area:accessibility",
]);

export const FEATURE_REQUEST_LABEL = "feature-request";
export const FEATURE_LIST_LABEL = "feature-request-list";

/**
 * Feature requests and the tracking issue that collates them. The triage never runs on the tracking issue,
 * and the fix-attempt workflow never works on any of these.
 */
export const NO_FIX_LABELS = Object.freeze(["enhancement", FEATURE_REQUEST_LABEL, FEATURE_LIST_LABEL]);

// Each status sets one label and clears the others.
export const STATUS_LABEL = Object.freeze({
  "needs-info": "needs-info",
  triaged: "triaged",
  duplicate: "duplicate",
  "not-a-bug": "not-a-bug",
  "feature-request": FEATURE_REQUEST_LABEL,
  "possibly-fixed": "possibly-fixed",
});
// Added alongside a status label, and never removed by a later triage.
export const EXTRA_STATUS_LABELS = Object.freeze({ "feature-request": ["enhancement"] });
const MANAGED_LABELS = [...new Set([...Object.values(STATUS_LABEL), FAILED_LABEL])];

/**
 * Status labels that wait on the reporter: their reply starts another triage pass (the issue-triage.yml
 * comment trigger).
 */
export const RETRIAGE_LABELS = Object.freeze(["needs-info", "possibly-fixed"]);

export const LIMITS = Object.freeze({ findings: 6000, reporterReply: 600 });

// The one tracking issue that collates feature requests. It's trusted only when the workflow's bot opened
// it, and the triage never runs on it.
export const BOT_LOGIN = "github-actions[bot]";
export const FEATURE_LIST_MARKER = "<!-- feature-request-list -->";
export const FEATURE_LIST_TITLE = "Feature requests";
export const FEATURE_LIST_INTRO = [
  "Feature requests collated by the automatic triage, one line per request.",
  "Each request stays open as its own issue. Nothing here is a commitment to build it.",
].join(" ");
const FEATURE_TITLE_LIMIT = 120;

// The whole comment is public, so links may point only at public pages.
export const LINK_ALLOWLIST = Object.freeze([
  { host: "www.dmforge.net" },
  { host: "dmforge.net" },
  { host: "github.com", path: "/tommyruin/forge-character-builder" },
]);
const LINK_REMOVED = "[link removed]";

// ---------------------------------------------------------------------------
// Checking the agent's output

const typeOf = (value) =>
  Array.isArray(value) ? "array" : value === null ? "null" : Number.isInteger(value) ? "integer" : typeof value;

/**
 * Checks a value against the subset of JSON Schema that triage.schema.json uses, and returns a list of
 * problems (empty when the value is valid).
 */
export function validateAgainstSchema(value, schema, at = "$") {
  const errors = [];
  const actual = typeOf(value);
  if (schema.type) {
    const matches = schema.type === actual || (schema.type === "number" && actual === "integer");
    if (!matches) return [`${at} should be ${schema.type}, not ${actual}`];
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${at} should be one of ${schema.enum.join(", ")}`);
  }
  if (actual === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${at} is shorter than ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${at} is longer than ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) {
      errors.push(`${at} doesn't match ${schema.pattern}`);
    }
  }
  if (actual === "integer" || actual === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at} is below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at} is above ${schema.maximum}`);
  }
  if (actual === "array") {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${at} has fewer than ${schema.minItems} items`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${at} has more than ${schema.maxItems} items`);
    }
    if (schema.items) {
      value.forEach((item, index) => errors.push(...validateAgainstSchema(item, schema.items, `${at}[${index}]`)));
    }
  }
  if (actual === "object") {
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push(`${at}.${key} is required`);
    }
    for (const [key, item] of Object.entries(value)) {
      const property = schema.properties?.[key];
      if (property) errors.push(...validateAgainstSchema(item, property, `${at}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${at}.${key} isn't allowed`);
    }
  }
  return errors;
}

export function loadSchema(file = SCHEMA_PATH) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Parses and checks triage.json. Returns { ok, triage } or { ok, errors }. */
export function parseTriage(text, schema = loadSchema()) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`triage.json isn't JSON: ${error.message}`] };
  }
  const errors = validateAgainstSchema(value, schema);
  if (!errors.length && value.status === "duplicate" && !value.duplicateOf) {
    errors.push("$.duplicateOf is required when status is duplicate");
  }
  if (!errors.length && value.status !== "duplicate" && value.duplicateOf) {
    errors.push("$.duplicateOf is only allowed when status is duplicate");
  }
  if (!errors.length && "fixedIn" in value) {
    const { fixedIn } = value;
    if (value.status !== "possibly-fixed") {
      errors.push("$.fixedIn is only allowed when status is possibly-fixed");
    } else if (fixedIn.where === "released" && !fixedIn.version) {
      errors.push("$.fixedIn.version is required when where is released");
    } else if (fixedIn.where === "unreleased" && "version" in fixedIn) {
      errors.push("$.fixedIn.version is only allowed when where is released");
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, triage: value };
}

// ---------------------------------------------------------------------------
// Cleaning text

export function isAllowedLink(url, allowlist = LINK_ALLOWLIST) {
  let parsed;
  try {
    parsed = new URL(/^www\./i.test(url) ? `https://${url}` : url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  return allowlist.some(
    (entry) =>
      entry.host === host && (!entry.path || pathname === entry.path || pathname.startsWith(`${entry.path}/`)),
  );
}

function cap(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

// @user, @org/team and @-runs. An address such as name@example.com has a word character before the @
// and is left alone.
const stripMentions = (text) => text.replace(/(^|[^\w@])@+(?=[\w-])/g, "$1");

function cleanLinks(text, allowlist) {
  return (
    text
      // Markdown links and images keep their text when the link isn't allowed.
      .replace(/!?\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)/g, (whole, label, url) =>
        isAllowedLink(url, allowlist) && !whole.startsWith("!") ? whole : label || LINK_REMOVED,
      )
      // <https://…> autolinks.
      .replace(/<((?:https?:\/\/|www\.)[^\s>]+)>/gi, (whole, url) =>
        isAllowedLink(url, allowlist) ? whole : LINK_REMOVED,
      )
      // Bare links. Trailing punctuation isn't part of the link.
      .replace(/(?<![\w/(<])(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>()\]]+/gi, (url) => {
        const trimmed = url.replace(/[.,;:!?'"]+$/, "");
        const rest = url.slice(trimmed.length);
        return (isAllowedLink(trimmed, allowlist) ? trimmed : LINK_REMOVED) + rest;
      })
  );
}

/**
 * Cleans text the agent wrote. Outside code, mentions and links that aren't allowlisted go and raw HTML
 * is escaped; `wholeText` cleans code spans too (for the reporter's reply, where nothing should ping or
 * link).
 */
export function sanitise(text, { allowlist = LINK_ALLOWLIST, maxLength, wholeText = false }) {
  const source = String(text ?? "").replace(/\r\n?/g, "\n");
  const clean = (part) => cleanLinks(stripMentions(part), allowlist).replace(/<(?=[A-Za-z/!?])/g, "&lt;");
  const result = wholeText
    ? clean(source)
    : source
        .split(/(```[\s\S]*?```|`[^`\n]*`)/)
        .map((part, index) => (index % 2 ? part : clean(part)))
        .join("");
  return cap(result.trim(), maxLength);
}

/** The labels to add: allowlisted agent labels plus the status label. */
export function chooseLabels(triage) {
  const wanted = new Set();
  for (const label of triage.labels ?? []) {
    if (TRIAGE_LABEL_ALLOWLIST.includes(label)) wanted.add(label);
  }
  wanted.add(STATUS_LABEL[triage.status]);
  for (const label of EXTRA_STATUS_LABELS[triage.status] ?? []) wanted.add(label);
  const add = [...wanted];
  const remove = MANAGED_LABELS.filter((label) => !wanted.has(label));
  return { add, remove };
}

/** `version 2.9.0. Evidence: …` or `unreleased. Evidence: …`. */
export function describeFix(fixedIn) {
  const where = fixedIn.where === "released" ? `version ${fixedIn.version}` : "unreleased";
  const evidence = sanitise(fixedIn.evidence.replace(/\s+/g, " "), { maxLength: 300 });
  return `${where}. Evidence: ${evidence}`;
}

export function buildTriageComment(triage, { add, featureList }) {
  const findings = sanitise(triage.findings, { maxLength: LIMITS.findings });
  const reply = sanitise(triage.reporterReply, { maxLength: LIMITS.reporterReply, wholeText: true });
  const lines = [
    TRIAGE_MARKER,
    "### Automatic first look",
    "",
    `**Status:** ${triage.status}`,
    `**Labels:** ${add.map((label) => `\`${label}\``).join(", ")}`,
  ];
  if (triage.status === "duplicate") lines.push(`**Possible duplicate of:** #${triage.duplicateOf}`);
  if (triage.fixedIn) lines.push(`**Possibly fixed in:** ${describeFix(triage.fixedIn)}`);
  if (featureList) lines.push(`**Added to the feature request list:** #${featureList}`);
  lines.push(
    "",
    findings,
    "",
    "**For the reporter:**",
    "",
    reply
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n"),
    "",
    "_Written by an automatic triage pass. A maintainer reviews it before acting._",
  );
  return { body: lines.join("\n"), reply };
}

// ---------------------------------------------------------------------------
// The feature request list

const issueLabels = (issue) => (issue?.labels ?? []).map((label) => label?.name ?? label);

/** The tracking issue: labelled, or opened by the bot with the marker. */
export function isFeatureList(issue) {
  if (issueLabels(issue).includes(FEATURE_LIST_LABEL)) return true;
  return issue?.user?.login === BOT_LOGIN && String(issue?.body ?? "").includes(FEATURE_LIST_MARKER);
}

/** `- [ ] Title (#12, GitHub, 2026-12-16)`, with any `tool:` labels before the date. */
export function featureListLine(issue, labels, now = new Date()) {
  const title =
    sanitise(issue.title, { maxLength: FEATURE_TITLE_LIMIT, wholeText: true })
      .replace(/\s+/g, " ")
      .trim() || "Untitled request";
  const tools = [...new Set(labels)].filter((label) => label.startsWith("tool:"));
  const date = /^\d{4}-\d{2}-\d{2}/.test(issue.created_at ?? "")
    ? issue.created_at.slice(0, 10)
    : now.toISOString().slice(0, 10);
  return `- [ ] ${title} (${[`#${issue.number}`, "GitHub", ...tools, date].join(", ")})`;
}

/** Whether the list already has a line for this issue (its last brackets). */
export function listsIssue(body, number) {
  return new RegExp(`^- \\[[ xX]\\] .*\\(#${number}, [^()]*\\)\\s*$`, "m").test(
    String(body ?? "").replace(/\r\n?/g, "\n"),
  );
}

async function findFeatureList(github, repository) {
  const query = `state=open&labels=${encodeURIComponent(FEATURE_LIST_LABEL)}&creator=${encodeURIComponent(BOT_LOGIN)}`;
  const candidates = await github.get(`/repos/${repository}/issues?${query}&per_page=100`);
  return (
    (Array.isArray(candidates) ? candidates : [])
      .filter(
        (issue) =>
          !issue.pull_request &&
          issue.user?.login === BOT_LOGIN &&
          String(issue.body ?? "").includes(FEATURE_LIST_MARKER),
      )
      .sort((a, b) => a.number - b.number)[0] ?? null
  );
}

/**
 * Adds a feature request to the tracking issue, opening it on first use. Appends one line and never edits
 * the others; an issue already listed isn't added again. Returns the tracking issue's number.
 */
export async function recordFeatureRequest(
  github,
  repository,
  issue,
  labels,
  { now = new Date(), dryRun = false, log = console.log } = {},
) {
  const line = featureListLine(issue, labels, now);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const list = await findFeatureList(github, repository);
    if (!list) {
      if (dryRun) {
        log(`Would open "${FEATURE_LIST_TITLE}" with: ${line}`);
        return null;
      }
      const created = await github.post(`/repos/${repository}/issues`, {
        title: FEATURE_LIST_TITLE,
        body: `${FEATURE_LIST_MARKER}\n${FEATURE_LIST_INTRO}\n\n${line}\n`,
        labels: [FEATURE_LIST_LABEL],
      });
      log(`Opened the feature request list #${created.number}.`);
      return created.number;
    }
    if (listsIssue(list.body, issue.number)) return list.number;
    if (dryRun) {
      log(`Would add to the feature request list #${list.number}: ${line}`);
      return list.number;
    }
    const body = String(list.body ?? "").replace(/\s*$/, "");
    await github.patch(`/repos/${repository}/issues/${list.number}`, { body: `${body}\n${line}\n` });
    // Two triage runs can edit the list at once; check the line survived.
    const check = await github.get(`/repos/${repository}/issues/${list.number}`);
    if (listsIssue(check.body, issue.number)) {
      log(`Added #${issue.number} to the feature request list #${list.number}.`);
      return list.number;
    }
  }
  throw new Error(`Couldn't add #${issue.number} to the feature request list.`);
}

// ---------------------------------------------------------------------------
// Posting

export function parseArgs(args) {
  const options = { dryRun: false };
  const valued = new Set(["--issue", "--triage", "--repo"]);
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run") options.dryRun = true;
    else if (valued.has(argument)) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${argument} needs a value.`);
      options[argument.slice(2)] = value;
      index += 1;
    } else throw new Error(`Unknown option "${argument}".`);
  }
  if (!/^[1-9]\d*$/.test(options.issue ?? "")) throw new Error("--issue needs an issue number.");
  if (!options.triage) throw new Error("--triage needs the triage.json path.");
  return options;
}

/** The CLI without process globals, so tests can drive it end to end. */
export async function runApplyTriage(
  args,
  {
    env = process.env,
    githubFetch = globalThis.fetch,
    sleep,
    log = console.log,
    readFile = (file) => readFileSync(file, "utf8"),
    schema = loadSchema(),
    now = () => new Date(),
  } = {},
) {
  const options = parseArgs(args);
  const repository = assertRepository(options.repo || env.GITHUB_REPOSITORY);
  const token = env.GITHUB_TOKEN?.trim() || env.GH_TOKEN?.trim();
  if (!token) throw new Error("GITHUB_TOKEN is required.");
  const github = createGithubApi({ token, fetchImpl: githubFetch, sleep });
  const issuePath = `/repos/${repository}/issues/${options.issue}`;
  const issue = await github.get(issuePath);
  if (isFeatureList(issue)) {
    log(`::notice::#${options.issue} is the feature request list. It is never triaged.`);
    return { ok: true, skipped: true };
  }
  const labels = issueLabels(issue);

  let text;
  try {
    text = readFile(options.triage);
  } catch {
    text = null;
  }
  const result =
    text === null
      ? { ok: false, errors: ["triage.json is missing: the agent wrote no result."] }
      : parseTriage(text, schema);
  if (!result.ok) {
    for (const error of result.errors.slice(0, 20)) log(`Invalid triage: ${error}`);
    if (!options.dryRun) await github.post(`${issuePath}/labels`, { labels: [FAILED_LABEL] });
    log(`${options.dryRun ? "Would label" : "Labelled"} #${options.issue} ${FAILED_LABEL}. Nothing was posted.`);
    return { ok: false, errors: result.errors };
  }

  const triage = result.triage;
  const { add, remove } = chooseLabels(triage);
  const isFeatureRequest = triage.status === "feature-request";
  if (options.dryRun) {
    log(`Would add labels ${add.join(", ")} to #${options.issue}.`);
    const featureList = isFeatureRequest
      ? await recordFeatureRequest(github, repository, issue, [...labels, ...add], { now: now(), dryRun: true, log })
      : null;
    const { body, reply } = buildTriageComment(triage, { add, featureList });
    log(`Would comment:\n${body}`);
    return { ok: true, add, remove, body, reply, featureList };
  }

  await github.post(`${issuePath}/labels`, { labels: add });
  for (const label of remove.filter((name) => labels.includes(name))) {
    try {
      await github.del(`${issuePath}/labels/${encodeURIComponent(label)}`);
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  // Listed before the comment goes out, so the reply's "added to the list" holds.
  const featureList = isFeatureRequest
    ? await recordFeatureRequest(github, repository, issue, [...labels, ...add], { now: now(), log })
    : null;
  const { body, reply } = buildTriageComment(triage, { add, featureList });
  await github.post(`${issuePath}/comments`, { body });
  log(`Triaged #${options.issue}: ${triage.status} (${add.join(", ")}).`);
  return { ok: true, add, remove, body, reply, featureList };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runApplyTriage(process.argv.slice(2))
    .then((result) => {
      if (result?.ok === false) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
