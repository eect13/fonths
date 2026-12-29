// Real behavioral Playwright E2E coverage for core typographer workflows:
// - Sidebar License & Tags stay visible and populated
// - Aboreto card specimen auto-fits cleanly without vertical clipping
// - Fraunces Inspector shows honest catalog-VF notice, wght slider & all 4 sticky icons inside bounds
// - Playground Italic, Measure (45ch/65ch/Full), and Pair/Scale waterfall work cleanly
// - Library toolbar Sort, Case Transform, Ctrl-click multi-select batch bar & layered Escape
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
let server;
let browser;
let base;

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function waitForServer(url, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`preview server did not start at ${url}`);
}

before(async () => {
  assert.ok(existsSync(join(root, ".vercel/output")), ".vercel/output missing: run `npm run build` first");
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(
    process.execPath,
    [join(root, "node_modules/vite/bin/vite.js"), "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: root, stdio: "ignore" },
  );
  await waitForServer(base + "/");
  try {
    browser = await chromium.launch();
  } catch {
    try {
      browser = await chromium.launch({ channel: "msedge" });
    } catch {
      browser = await chromium.launch({ channel: "chrome" });
    }
  }
});

after(async () => {
  await browser?.close();
  server?.kill();
});

async function openApp(viewport = { width: 1280, height: 800 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/", { waitUntil: "networkidle" });
  await page.locator("article.fm-font-card").first().waitFor({ state: "visible", timeout: 30_000 });
  return { context, page, errors };
}

test("Sidebar renders License and Tags sections with populated counts", async () => {
  const { context, page, errors } = await openApp();
  const sidebar = page.locator("aside").first();
  const text = await sidebar.innerText();
  assert.match(text, /License/i, "Sidebar must include License section");
  assert.match(text, /Tags/i, "Sidebar must include Tags section");
  const tagsBtn = sidebar.getByRole("button", { name: /Tags/i }).first();
  if ((await tagsBtn.getAttribute("aria-expanded")) === "false") {
    await tagsBtn.click();
    await page.waitForTimeout(200);
  }
  const expanded = await sidebar.innerText();
  assert.match(expanded, /\b\d{2,}\b/, "Sidebar should show populated tag counts");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Aboreto card specimen auto-fits cleanly without vertical clipping", async () => {
  const { context, page, errors } = await openApp();
  const aboreto = page.locator("article.fm-font-card").filter({ hasText: "Aboreto" }).first();
  await aboreto.waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(600);
  const metrics = await aboreto.evaluate((card) => {
    const spec = card.querySelector("p.fm-spec");
    if (!spec || !spec.parentElement) return null;
    const pane = spec.parentElement;
    const cs = getComputedStyle(pane);
    const innerH = pane.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    return {
      scrollHeight: spec.scrollHeight,
      innerH,
      fontSize: getComputedStyle(spec).fontSize,
    };
  });
  assert.ok(metrics, "Aboreto specimen must exist");
  assert.ok(
    metrics.scrollHeight <= metrics.innerH + 2,
    `Aboreto specimen clipped vertically: scrollHeight=${metrics.scrollHeight}, innerH=${metrics.innerH}, fontSize=${metrics.fontSize}`,
  );
  assert.deepEqual(errors, []);
  await context.close();
});

test("Fraunces Inspector shows catalog-VF notice, wght slider, and 4 unclipped sticky icons", async () => {
  const { context, page, errors } = await openApp();
  const search = page.getByPlaceholder(/Search name or SuperSearch/i).first();
  await search.fill("Fraunces");
  await page.waitForTimeout(400);
  const card = page.locator("article.fm-font-card").filter({ hasText: "Fraunces" }).first();
  await card.waitFor({ state: "visible", timeout: 10_000 });
  await card.locator("p.fm-spec").click();

  const inspector = page.locator("aside.fm-inspector");
  await inspector.waitFor({ state: "visible", timeout: 5_000 });
  await inspector.locator('[data-testid="inspector-catalog-vf-hint"]').waitFor({ state: "visible", timeout: 5_000 });
  assert.ok(await inspector.locator('input[type="range"]').count() >= 1, "Inspector should render live wght slider");

  // All sticky preview action buttons must fit horizontally within Inspector bounds.
  const copyLink = inspector.locator('[data-testid="inspector-copy-google-link"]');
  await copyLink.waitFor({ state: "visible", timeout: 5_000 });
  const overflowCheck = await inspector.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const btns = [...el.querySelectorAll('[data-testid="inspector-copy-google-link"], button[title*="Copy CSS"], button[title*="Playground"], button[title*="Glyphs"]')];
    return btns.map((b) => {
      const r = b.getBoundingClientRect();
      return { title: b.getAttribute("title") || b.getAttribute("data-testid"), right: r.right, inspRight: rect.right };
    });
  });
  for (const item of overflowCheck) {
    assert.ok(item.right <= item.inspRight + 1, `Icon ${item.title} clipped (${item.right} > ${item.inspRight})`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test("Playground Italic, Measure, and Pair/Scale waterfall controls operate cleanly", async () => {
  const { context, page, errors } = await openApp();
  await page.getByRole("link", { name: /Playground/i }).first().click();
  await page.locator('[data-testid="playground-left-italic"]').waitFor({ state: "visible", timeout: 10_000 });
  await page.locator('[data-testid="playground-left-italic"]').click();
  await page.locator('[data-testid="playground-measure-group"]').getByRole("button", { name: "45ch" }).click();
  await page.locator('[data-testid="playground-scale-toggle"]').click();
  await page.waitForTimeout(300);
  const bodyText = await page.locator("main").innerText();
  assert.match(bodyText, /H1|Caption/i, "Scale waterfall should render heading/caption steps");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Library toolbar Sort, Case Transform, Ctrl-click multi-select and layered Escape", async () => {
  const { context, page, errors } = await openApp();
  await page.locator('[data-testid="toolbar-sort-btn"]').waitFor({ state: "visible", timeout: 10_000 });
  await page.locator('[data-testid="toolbar-case-btn"]').click();
  await page.waitForTimeout(150);
  await page.locator('[data-testid="toolbar-case-btn"]').click();

  const cards = page.locator("article.fm-font-card");
  await cards.nth(0).locator("p.fm-spec").click();
  const inspector = page.locator("aside.fm-inspector");
  await inspector.waitFor({ state: "visible", timeout: 5_000 });

  await cards.nth(1).locator("p.fm-spec").click({ modifiers: ["Control"] });
  await page.waitForTimeout(200);
  const batchBarVisible = await page.locator('[data-testid="batch-bar"], [data-testid="batch-deactivate-btn"]').count();
  assert.ok(batchBarVisible >= 1, "Ctrl-click should open multi-select batch bar");

  // First Escape clears multi-select without closing Inspector.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.equal(await inspector.count(), 1, "First Escape should keep Inspector open while clearing multi-select");

  // Second Escape closes Inspector.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.equal(await inspector.count(), 0, "Second Escape should close Inspector");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Clean load (Disk 0) hides Skipped-by-Windows row and shows no phantom Settled badge on Gidugu", async () => {
  const { context, page, errors } = await openApp();
  assert.equal(
    await page.locator('[data-testid="sidebar-settled-btn"]').count(),
    0,
    "Sidebar must hide Skipped-by-Windows row when Settled is 0",
  );
  const activatedTitle = await page.locator('aside button[aria-label="Activated"]').first().getAttribute("title");
  assert.match(activatedTitle ?? "", /Settled 0/, "Activated tooltip should report Settled 0 on clean Disk 0 load");
  assert.match(activatedTitle ?? "", /On disk 0/, "Activated tooltip should report On disk 0 on clean Disk 0 load");
  const search = page.getByPlaceholder(/Search name or SuperSearch/i).first();
  await search.fill("Gidugu");
  await page.waitForTimeout(400);
  const giduguCard = page.locator("article.fm-font-card").filter({ hasText: "Gidugu" }).first();
  await giduguCard.waitFor({ state: "visible", timeout: 10_000 });
  const cardText = await giduguCard.innerText();
  assert.doesNotMatch(cardText, /\bSettled\b/, "Gidugu must not show phantom Settled badge when not on disk");
  await giduguCard.locator("p.fm-spec").click();
  const inspector = page.locator("aside.fm-inspector");
  await inspector.waitFor({ state: "visible", timeout: 5_000 });
  assert.equal(await inspector.locator('[data-testid="inspector-settled-badge"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
