/**
 * `npm run capture:web`: writes the docs screenshots and videos to
 * `docs/assets/` from the capture fixture workspace. Not part of `npm test`; a
 * missing build, workspace, or Chromium exits 0. Plans are picked through the
 * API, so no id is hard-coded, and every capture waits on a rendered signal.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { startServer, type ServeHandle } from '../serve/server';
import type { PlanSummary, PlanDetail, Task, WorkspaceConfig } from '../serve/workspace-model';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const WORKSPACE_ROOT = process.env.CAPTURE_WORKSPACE
  ? path.resolve(process.env.CAPTURE_WORKSPACE)
  : path.join(__dirname, 'fixtures', 'capture-workspace');
const ASSETS_DIR = path.join(REPO_ROOT, 'dist-web');
const INDEX_HTML = path.join(ASSETS_DIR, 'index.html');
const OUT_DIR = path.join(REPO_ROOT, 'docs', 'assets');

const VIEWPORT = { width: 1440, height: 900 } as const;

const log = (msg: string): void => console.log(`[capture:web] ${msg}`);

type Picked = { detail: PlanDetail; task: Task; graphDetail: PlanDetail };

/** `content` lets the save video restore the file. */
type PickedConfig = { kind: string; id: string; content: string };

const TIMEOUT_MS = 20_000;

/** Video pacing only, never a readiness wait. */
const beat = async (page: Page, ms = 900): Promise<void> => {
  await page.waitForTimeout(ms);
};

/** Hover first so videos show the pointer travel. */
const clickVisibly = async (target: Locator): Promise<void> => {
  await target.hover();
  await target.click();
};

/** Playwright records no cursor, so draw one. A string keeps browser globals out of TS. */
const CURSOR_INIT_SCRIPT = `(() => {
  const install = () => {
    if (document.getElementById('__capture_cursor__')) return;
    const dot = document.createElement('div');
    dot.id = '__capture_cursor__';
    dot.style.cssText = [
      'position:fixed',
      'top:0',
      'left:0',
      'width:22px',
      'height:22px',
      'margin:-11px 0 0 -11px',
      'border-radius:50%',
      'background:rgba(255,64,96,0.45)',
      'border:2px solid rgba(255,64,96,0.95)',
      'box-shadow:0 0 8px rgba(255,64,96,0.6)',
      'pointer-events:none',
      'z-index:2147483647',
      'transition:transform 80ms ease-out',
      'transform:translate(0,0) scale(1)',
    ].join(';');
    document.body.appendChild(dot);
    let x = 0;
    let y = 0;
    document.addEventListener('mousemove', e => {
      x = e.clientX;
      y = e.clientY;
      dot.style.left = x + 'px';
      dot.style.top = y + 'px';
    }, true);
    document.addEventListener('mousedown', () => {
      dot.style.transform = 'translate(0,0) scale(0.55)';
    }, true);
    document.addEventListener('mouseup', () => {
      dot.style.transform = 'translate(0,0) scale(1)';
    }, true);
  };
  if (document.body) install();
  else document.addEventListener('DOMContentLoaded', install);
})();`;

/** A documentation tool, not a test gate. */
function skip(reason: string): never {
  log(`Skipping capture: ${reason}`);
  process.exit(0);
}

/** Mirrors the swimlane task id text. */
const pad2 = (n: number | undefined): string => String(n ?? 0).padStart(2, '0');

const isDone = (task: Task): boolean => task.status === 'completed';

/** Prefers tasks, a dependency graph, a mermaid block, and a done task. */
const selectPlan = async (baseUrl: string, summaries: PlanSummary[]): Promise<Picked | null> => {
  // The detail routes reach active plans only.
  const details: PlanDetail[] = [];
  for (const s of summaries.filter(s => !s.archived)) {
    const res = await fetch(`${baseUrl}/api/plans/${encodeURIComponent(s.name)}`);
    if (!res.ok) continue;
    details.push((await res.json()) as PlanDetail);
  }

  const hasGraph = (p: PlanDetail): boolean =>
    p.phases.length > 1 || p.tasks.some(t => t.dependencies.length > 0);
  const hasDone = (p: PlanDetail): boolean => p.tasks.some(isDone);
  const hasMermaid = (p: PlanDetail): boolean => p.mermaid.length > 0;

  const score = (p: PlanDetail): number =>
    (p.tasks.length > 0 ? 1 : 0) +
    (hasGraph(p) ? 4 : 0) +
    (hasMermaid(p) ? 2 : 0) +
    (hasDone(p) ? 1 : 0);

  const ranked = details
    .filter(p => p.tasks.length > 0)
    .sort((a, b) => score(b) - score(a) || b.tasks.length - a.tasks.length);

  const chosen = ranked[0];
  if (!chosen) return null;

  // A task without an id cannot be deep-linked.
  const task =
    chosen.tasks.find(t => isDone(t) && t.id != null) ??
    chosen.tasks.find(t => t.id != null) ??
    chosen.tasks[0];
  if (!task) return null;

  // The Graph capture wants another plan with the fewest tasks, for a cleaner DAG.
  const graphDetail =
    details
      .filter(p => p.id !== chosen.id && hasGraph(p))
      .sort((a, b) => a.tasks.length - b.tasks.length)[0] ?? chosen;

  return { detail: chosen, task, graphDetail };
};

/** The first hook, else the first template. */
const selectConfig = async (baseUrl: string): Promise<PickedConfig | null> => {
  const res = await fetch(`${baseUrl}/api/config`);
  if (!res.ok) return null;
  const cfg = (await res.json()) as WorkspaceConfig;
  for (const kind of ['hooks', 'templates'] as const) {
    const file = cfg[kind][0];
    if (file) return { kind, id: file.id, content: file.content };
  }
  return null;
};

const shot = async (page: Page, name: string): Promise<void> => {
  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage: false });
  log(`wrote ${name}.png`);
};

/** One context per video, since Playwright writes one webm per context. */
const video = async (
  browser: Browser,
  baseUrl: string,
  name: string,
  action: (page: Page) => Promise<void>
): Promise<void> => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-capture-vid-'));
  const context: BrowserContext = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: tmpDir, size: VIEWPORT },
    baseURL: baseUrl,
  });
  await context.addInitScript(CURSOR_INIT_SCRIPT);
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  try {
    await action(page);
  } finally {
    await page.close();
    await context.close();
  }
  // Copy, not rename: the temp dir may be on another filesystem (EXDEV).
  const produced = fs.readdirSync(tmpDir).find(f => f.endsWith('.webm'));
  if (produced) {
    fs.copyFileSync(path.join(tmpDir, produced), path.join(OUT_DIR, `${name}.webm`));
    log(`wrote ${name}.webm`);
  } else {
    log(`WARN: no webm produced for ${name}`);
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
};

const gotoPlan = async (page: Page, baseUrl: string, planKey: string): Promise<void> => {
  await page.goto(`${baseUrl}/plans/${encodeURIComponent(planKey)}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForSelector('[role="tablist"]');
};

const captureStills = async (
  context: BrowserContext,
  baseUrl: string,
  picked: Picked | null,
  archived: boolean,
  config: PickedConfig | null
): Promise<void> => {
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT_MS);
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('aside');
    await page.waitForSelector('[data-testid="board-column"]');
    await shot(page, 'plans-board');

    await page.getByText('Cards', { exact: true }).click();
    await page.waitForSelector('[data-testid="plan-card"]');
    await shot(page, 'plans-cards');

    if (picked) {
      const { detail, task, graphDetail } = picked;

      await gotoPlan(page, baseUrl, detail.name);
      const designTab = page.getByRole('tab', { name: 'Design', exact: true });
      if ((await designTab.count()) > 0) await designTab.click();
      await page.waitForSelector('[data-testid="reader"]');
      await shot(page, 'plan-detail-plan');

      await gotoPlan(page, baseUrl, graphDetail.name);
      await page.getByRole('tab', { name: 'Graph' }).click();
      await page.waitForSelector('[data-testid="graph"]');
      await page.waitForSelector('.mermaid-host svg');
      await shot(page, 'plan-detail-graph');

      await gotoPlan(page, baseUrl, detail.name);
      await page.getByRole('tab', { name: 'Tasks' }).click();
      await page.waitForSelector('[data-testid="swimlanes"]');
      await shot(page, 'plan-detail-tasks-swimlanes');

      await page.goto(`${baseUrl}/plans/${encodeURIComponent(detail.name)}/tasks/${task.id}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForSelector('[data-testid="reader"]');
      await shot(page, 'task-detail');

      const notesTab = page.getByRole('tab', { name: 'Implementation Notes' });
      if ((await notesTab.count()) > 0) {
        await notesTab.click();
        await page.waitForSelector('[data-testid="reader"]');
        await shot(page, 'task-detail-implementation-notes');
      } else {
        log('skip task-detail-implementation-notes.png (selected task has no notes section)');
      }
    } else {
      log('skip Plan Detail / Graph / Tasks / Task Detail stills (no plan with tasks found)');
    }

    await page.goto(`${baseUrl}/archive`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Archive' }).waitFor();
    if (archived) {
      await page.waitForSelector('[data-testid="archive-row"]');
    }
    await shot(page, 'archive-all');

    await page.goto(`${baseUrl}/customize`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="config-card"]');
    await shot(page, 'customize-hooks');

    await page.getByRole('tab', { name: 'Templates' }).click();
    await page.waitForSelector('[data-testid="config-card"]');
    await shot(page, 'customize-templates');

    if (config) {
      await page.goto(`${baseUrl}/customize/${config.kind}/${config.id}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForSelector('.cm-editor');
      await shot(page, 'customize-detail-editor');
    } else {
      log('skip customize-detail-editor.png (no config files found)');
    }
  } finally {
    await page.close();
  }
};

const captureVideos = async (
  browser: Browser,
  baseUrl: string,
  picked: Picked | null,
  config: PickedConfig | null
): Promise<void> => {
  if (picked) {
    const { detail, task } = picked;

    // Clicks, not URL jumps, so the navigation is followable.
    await video(browser, baseUrl, 'nav-plans-to-task-detail', async page => {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="board-column"]');
      await beat(page);
      await clickVisibly(
        page.locator('[data-testid="board-card"]', { hasText: `#${detail.id}` }).first()
      );
      await page.waitForSelector('[data-testid="reader"]');
      await beat(page);
      await clickVisibly(page.getByRole('tab', { name: 'Tasks' }));
      await page.waitForSelector('[data-testid="swimlanes"]');
      await beat(page);
      await clickVisibly(
        page.locator('[data-testid="lane-task"]', { hasText: `task · ${pad2(task.id)}` }).first()
      );
      await page.waitForSelector('[data-testid="reader"]');
      await beat(page, 1200);
    });

    await video(browser, baseUrl, 'plan-detail-tab-switch', async page => {
      await gotoPlan(page, baseUrl, detail.name);
      await page.waitForSelector('[data-testid="reader"]');
      await beat(page);
      const designTab = page.getByRole('tab', { name: 'Design', exact: true });
      if ((await designTab.count()) > 0) {
        await clickVisibly(designTab);
        await page.waitForSelector('[data-testid="blueprint-rail"]');
        await beat(page);
      }
      await clickVisibly(page.getByRole('tab', { name: 'Graph' }));
      await page.waitForSelector('.mermaid-host svg');
      await beat(page);
      await clickVisibly(page.getByRole('tab', { name: 'Tasks' }));
      await page.waitForSelector('[data-testid="swimlanes"]');
      await beat(page);
      await clickVisibly(page.getByRole('tab', { name: /^(Overview|Plan)$/ }));
      await page.waitForSelector('[data-testid="reader"]');
      await beat(page, 1200);
    });
  } else {
    log('skip plan-detail interaction videos (no plan with tasks found)');
  }

  await video(browser, baseUrl, 'plans-board-cards-switch', async page => {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="board-column"]');
    await beat(page);
    await clickVisibly(page.getByText('Cards', { exact: true }));
    await page.waitForSelector('[data-testid="plan-card"]');
    await beat(page);
    await clickVisibly(page.getByText('Board', { exact: true }));
    await page.waitForSelector('[data-testid="board-column"]');
    await beat(page, 1200);
  });

  // Save writes a real config file, so restore it to keep the fixture pristine.
  if (config) {
    try {
      await video(browser, baseUrl, 'customize-editor-save', async page => {
        await page.goto(`${baseUrl}/customize/${config.kind}/${config.id}`, {
          waitUntil: 'domcontentloaded',
        });
        await page.waitForSelector('.cm-editor');
        await beat(page);
        await clickVisibly(page.locator('.cm-editor .cm-content'));
        await page.keyboard.press('Control+End');
        await page.keyboard.type('\n<!-- capture demo edit -->\n', { delay: 60 });
        await beat(page);
        // Wait on the PUT, not the "saved" label: SSE revalidation clears it at once.
        const saved = page.waitForResponse(
          r => r.request().method() === 'PUT' && r.url().includes('/api/config/') && r.ok()
        );
        await clickVisibly(page.getByRole('button', { name: 'Save', exact: true }));
        await saved;
        await beat(page, 1200);
      });
    } finally {
      await fetch(`${baseUrl}/api/config/${config.kind}/${config.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: config.content }),
      }).catch(() => undefined);
    }
  } else {
    log('skip customize-editor-save.webm (no config files found)');
  }
};

const main = async (): Promise<void> => {
  if (!fs.existsSync(INDEX_HTML)) {
    skip(
      `dist-web not built (missing ${path.relative(REPO_ROOT, INDEX_HTML)}). ` +
        `Run \`npm run build:web\` first.`
    );
  }
  if (!fs.existsSync(WORKSPACE_ROOT)) {
    skip(`no .ai/strikethroo/ workspace at ${WORKSPACE_ROOT}.`);
  }

  let browser: Browser;
  try {
    // Paces the videos; the stills only take longer.
    browser = await chromium.launch({ slowMo: 400 });
  } catch (err) {
    skip(
      `Chromium is not installed (${err instanceof Error ? err.message : String(err)}). ` +
        `Run \`npx playwright install chromium\`.`
    );
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  let handle: ServeHandle | null = null;
  try {
    handle = await startServer({
      root: WORKSPACE_ROOT,
      port: 0,
      open: false,
      assetsDir: ASSETS_DIR,
      debounceMs: 100,
    });
    const baseUrl = handle.url;
    log(`serving ${WORKSPACE_ROOT} at ${baseUrl}`);

    const summaries = (await (await fetch(`${baseUrl}/api/plans`)).json()) as PlanSummary[];
    const picked = await selectPlan(baseUrl, summaries);
    if (picked) {
      log(`selected plan ${picked.detail.id} (${picked.detail.name}) for detail captures`);
      log(
        `selected plan ${picked.graphDetail.id} (${picked.graphDetail.name}) for the Graph capture`
      );
    } else {
      log('no plan with tasks available; detail captures will be skipped');
    }
    const archived = summaries.some(p => p.archived);
    const config = await selectConfig(baseUrl);

    // Hi-res stills at the same logical viewport.
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 2,
      baseURL: baseUrl,
    });
    try {
      await captureStills(context, baseUrl, picked, archived, config);
    } finally {
      await context.close();
    }

    await captureVideos(browser, baseUrl, picked, config);

    fs.copyFileSync(
      path.join(OUT_DIR, 'plans-board.png'),
      path.join(OUT_DIR, 'readme-preview.png')
    );
    log('wrote readme-preview.png (copy of plans-board.png)');

    log(`done. Assets written to ${path.relative(REPO_ROOT, OUT_DIR)}/`);
  } finally {
    await browser.close();
    if (handle) {
      const closed = new Promise<void>(r => handle!.server.close(() => r()));
      handle.server.closeAllConnections();
      await closed;
    }
  }
};

main().catch(err => {
  console.error('[capture:web] fatal error:', err);
  process.exit(1);
});
