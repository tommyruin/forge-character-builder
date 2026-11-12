#!/usr/bin/env node
/**
 * Browser smoke gate over the built client (apps/client/dist).
 *
 * Serves the production artifact at its real base path, waits for the engine
 * worker to reach interactive, creates a character, reloads the page, and
 * requires the character to survive in browser storage. Run
 * `npm run client:build` (or the root prepare script) first.
 */

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE_PATH = process.env.PUBLIC_BASE_PATH || "/";
const DIST = resolve(process.cwd(), "apps/client/dist");
const CHARACTER_NAME = `Smoke Test ${process.pid}`;

if (!existsSync(DIST)) {
  console.error(
    `[verify:browser] FAIL dist not found at ${DIST} — run npm run client:build first`
  );
  process.exit(1);
}

const mime = new Map([
  [".css", "text/css"],
  [".html", "text/html"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript"],
  [".json", "application/json"],
  [".mjs", "text/javascript"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".xml", "application/xml"],
]);

const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  if (!pathname.startsWith(BASE_PATH)) {
    response.writeHead(404).end();
    return;
  }
  let relative = pathname.slice(BASE_PATH.length);
  if (relative === "" || relative.endsWith("/")) relative += "index.html";
  let filename = join(DIST, relative);
  if (!existsSync(filename) || statSync(filename).isDirectory()) {
    const asIndex = join(DIST, relative, "index.html");
    if (existsSync(asIndex)) filename = asIndex;
    else {
      response.writeHead(404).end();
      return;
    }
  }
  response.writeHead(200, {
    "Content-Type": mime.get(extname(filename)) ?? "application/octet-stream",
  });
  response.end(readFileSync(filename));
});

await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const origin = `http://127.0.0.1:${server.address().port}`;
const url = `${origin}${BASE_PATH}`;

let failure = null;
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page
    .locator('[data-fcb-engine-ready="true"]')
    .waitFor({ state: "attached", timeout: 120_000 });

  // A first visit announces the release notes; dismiss them like a user would.
  const closeNotes = page.getByRole("button", { name: "Close patch notes" });
  if (await closeNotes.isVisible().catch(() => false)) {
    await closeNotes.click();
    await page
      .locator(".dmf-release-overlay")
      .waitFor({ state: "detached", timeout: 10_000 });
  }

  await page.locator(".fcb-character-create-form .fcb-input").fill(CHARACTER_NAME);
  await page.locator('.fcb-character-create-form button[type="submit"]').click();
  await page
    .getByText(CHARACTER_NAME, { exact: false })
    .first()
    .waitFor({ timeout: 60_000 });

  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .locator('[data-fcb-engine-ready="true"]')
    .waitFor({ state: "attached", timeout: 120_000 });
  await page
    .getByText(CHARACTER_NAME, { exact: false })
    .first()
    .waitFor({ timeout: 60_000 });

  // The Play tab: a roll lands in the log, and play state (temporary hit
  // points here, since a fresh character has no hit points yet) survives a
  // reload with the roll.
  const openPlay = async () => {
    const playTab = page.locator('[data-testid="section-play"]:visible').first();
    if (!(await playTab.isVisible().catch(() => false))) {
      await page.getByText(CHARACTER_NAME, { exact: false }).first().click();
    }
    await playTab.waitFor({ timeout: 60_000 });
    await playTab.click();
    await page.locator('[data-testid="play-tab"]').waitFor({ timeout: 60_000 });
  };
  await openPlay();
  const checksSection = page.getByRole("button", { name: "Checks", exact: true });
  if (await checksSection.isVisible().catch(() => false)) await checksSection.click();
  await page.locator('[data-testid="play-roll-check:strength"]').click();
  await page.locator('[data-testid="play-result-total"]').waitFor({ timeout: 10_000 });

  await page.locator('[data-testid="play-hp-amount"]').fill("3");
  await page.getByRole("button", { name: "Set temporary" }).click();
  await page.locator('[data-testid="play-temp-hp"]').waitFor({ timeout: 10_000 });
  // Nothing on the Play tab may move when play state changes: a status, a
  // roll and the conditions popover all have their own fixed place.
  const frame = () =>
    page.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? [Math.round(box.top), Math.round(box.height)] : null;
      };
      return JSON.stringify({
        vitals: rect('[data-testid="play-vitals"]'),
        list: rect(".fcb-play-primary"),
        rolls: rect('[data-testid="play-rolls"]'),
        details: rect(".fcb-play .fcb-description-panel"),
      });
    });
  const settled = await frame();
  await page.locator('[data-testid="play-vitals-more"]').click();
  await page.getByRole("button", { name: "Poisoned", exact: true }).click();
  await page.getByRole("button", { name: "Raise exhaustion" }).click();
  await page.keyboard.press("Escape");
  await page.locator('[data-testid="play-status"]').getByText("Poisoned").waitFor({ timeout: 10_000 });
  for (let count = 0; count < 8; count++) {
    await page.locator('[data-testid="play-roll-check:strength"]').click();
  }
  const moved = await frame();
  if (moved !== settled) {
    throw new Error(`the Play tab moved when play state changed (before ${settled}, after ${moved})`);
  }
  const rolled = await page.locator('[data-testid="play-result-total"]').innerText();
  // Play state is written shortly after a change; give the write its window.
  await page.waitForTimeout(600);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .locator('[data-fcb-engine-ready="true"]')
    .waitFor({ state: "attached", timeout: 120_000 });
  await openPlay();
  const temporary = await page.locator('[data-testid="play-temp-hp"]').innerText();
  if (!temporary.includes("3")) {
    throw new Error(`temporary hit points did not survive a reload (saw "${temporary}")`);
  }
  const kept = await page.locator('[data-testid="play-result-total"]').innerText();
  if (kept !== rolled) {
    throw new Error(`the roll log did not survive a reload (rolled ${rolled}, saw ${kept})`);
  }

  if (pageErrors.length) {
    throw new Error(`page errors during smoke run:\n${pageErrors.join("\n")}`);
  }
} catch (error) {
  failure = error;
} finally {
  await browser.close();
  server.close();
}

if (failure) {
  console.error(`[verify:browser] FAIL ${failure.message}`);
  process.exit(1);
}
console.log(
  "[verify:browser] PASS engine interactive, character created and persisted across reload, Play tab rolls and keeps its state"
);
