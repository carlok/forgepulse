import { expect, test, type Page } from '@playwright/test';

test.use({ timezoneId: 'Europe/Rome', viewport: { width: 1400, height: 900 } });

const ago = (days: number, hours = 0) => new Date(Date.now() - days * 86_400_000 - hours * 3_600_000).toISOString();
let serial = 0;
const commit = (days: number, actor = 'me', ai: string | null = null, hours = 0) => ({
  oid: `${(serial++).toString(16).padStart(40, '0')}`, authored_at: ago(days, hours), additions: 40, deletions: 10, changed_files: 2,
  is_merge: false, headline: 'feat: something', actor, ai_assistant: ai
});

const repositories = [
  {
    // Most commits, last touched a while ago.
    name: 'carlok/steady', description: 'Steady work', stars: 3, created_at: ago(200),
    commits: [...Array.from({ length: 30 }, (_, index) => commit(190 - index * 4, 'me', index % 2 ? 'Claude' : null)), commit(60, 'bot')],
    releases: [{ name: '<img src=x onerror="window.pwned=1">v1', day: ago(80).slice(0, 10) }], traffic: [{ day: ago(5).slice(0, 10), views: 7, clones: 11 }]
  },
  {
    name: 'carlok/fresh', description: 'Fresh work', stars: 1, created_at: ago(20),
    commits: [commit(9), commit(8, 'agent', 'Cursor'), commit(7, 'me', 'Claude', 1), commit(7), commit(3), commit(2)], releases: [], traffic: []
  },
  {
    // Only ever touched alongside steady, and silent for months.
    name: 'carlok/aside', description: 'A side project', stars: 0, created_at: ago(90),
    commits: [commit(78, 'me', null, 1), commit(74, 'me', null, 1)], releases: [], traffic: []
  }
];

async function open(page: Page, path: string, rows = repositories) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) problems.push(message.text()); });
  await page.route('**/api/health', (route) => route.fulfill({ json: { status: 'ok', git_ref: 'test' } }));
  await page.route('**/api/v1/sync-runs', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/activity', (route) => route.fulfill({ json: { repositories: rows } }));
  await page.goto(path);
  return problems;
}

const matrix = (page: Page) => page.locator('.activity-panel', { hasText: 'Repository activity matrix' });
const kpi = (page: Page, name: string) => page.locator('.kpis article', { hasText: name }).locator('strong');

test('the overview draws every diagram without errors', async ({ page }) => {
  const problems = await open(page, '/activity');
  await expect(page.getByRole('heading', { name: 'All repositories' })).toBeVisible();
  await expect(kpi(page, 'Commits')).toHaveText('39');
  const titles = await page.locator('.activity-panel h3').allTextContents();
  expect(titles).toEqual([
    'Repository activity matrix', 'Activity over time', 'Left behind', 'Where your hours sleep', 'Waiting for a release',
    'Worked on together', 'Pick up where you left off', 'Your records', 'Commit density by repository', 'Commits against views and clones', 'Every commit', 'Around the clock',
    'Weekday and hour', 'Active and quiet days', 'Estimated hours per week', 'Session lengths', 'Lines added and removed', 'Commit size candles',
    'Net lines by repository', 'Largest commits', 'Biggest days', 'Where your time went', 'Hours by weekday', 'Where your attention flowed', 'Time by repository', 'Who did the work', 'Growth by repository age', 'Repository map', 'Repository table'
  ]);
  // echarts may layer several canvases in one chart.
  await expect(page.locator('.activity-chart > div', { has: page.locator('canvas') })).toHaveCount(24);
  await expect(page.locator('.activity-empty')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('matrix cells name their dates, and a row opens its repository', async ({ page }) => {
  await open(page, '/activity?bucket=quarter');
  const chart = matrix(page).locator('.activity-chart > div');
  await chart.scrollIntoViewIfNeeded();
  const area = (await chart.boundingBox())!;
  // Rows start 62px down and are 18px tall; the newest bucket ends 84px from the right edge.
  await page.mouse.move(area.x + area.width - 100, area.y + 62 + 9);
  await expect(chart).toContainText(/fresh/);
  await expect(chart).toContainText(/commits?/);
  await page.mouse.click(area.x + area.width - 100, area.y + 62 + 9);
  await expect(page).toHaveURL(/\/activity\/carlok\/fresh\?bucket=quarter$/);
  await expect(page.getByRole('heading', { name: 'carlok/fresh' })).toBeVisible();
  await expect(kpi(page, 'Commits')).toHaveText('6');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'All repositories' })).toBeVisible();
});

test('sorting the matrix reorders its rows', async ({ page }) => {
  await open(page, '/activity');
  const image = () => matrix(page).locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await page.waitForTimeout(600);
  const byLast = await image();
  await matrix(page).getByRole('button', { name: 'Total', exact: true }).click();
  await expect(page).toHaveURL(/sort=total/);
  await expect.poll(image).not.toBe(byLast);
});

test('controls live in the URL and filter every figure', async ({ page }) => {
  await open(page, '/activity');
  await page.getByRole('button', { name: 'Bots' }).click();
  await expect(kpi(page, 'Commits')).toHaveText('38');
  await page.getByRole('button', { name: '30 days' }).click();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(kpi(page, 'Commits')).toHaveText('6');
  const url = page.url();
  expect(url).toMatch(/\/activity\?range=30&bucket=month&who=me,ai,agent$/);
  await page.goto(url);
  await expect(kpi(page, 'Commits')).toHaveText('6');
  await expect(page.getByRole('button', { name: 'Bots' })).toHaveAttribute('aria-pressed', 'false');
});

test('a repository without commits in the time frame disappears from the page', async ({ page }) => {
  await open(page, '/activity');
  const table = page.locator('.activity-panel', { hasText: 'Repository table' }).locator('tbody tr');
  await expect(table).toHaveCount(3);
  await expect(page.locator('.memories tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: '30 days' }).click();
  await expect(matrix(page)).toContainText('2 without commits here are hidden');
  await expect(table).toHaveCount(1);
  await expect(table).toContainText('fresh');
  await expect(page.locator('.memories')).toHaveCount(0);
  await expect(page.getByText('Nothing left behind in this time frame')).toBeVisible();
});

test('section links scroll without leaving a history entry', async ({ page }) => {
  await open(page, '/activity');
  const before = await page.evaluate(() => history.length);
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Comparison' }).click();
  await expect(page.getByRole('heading', { name: 'Comparison' })).toBeInViewport();
  expect(await page.evaluate(() => [history.length, location.hash])).toEqual([before, '']);
});

test('a repository page shows its own diagrams and never runs markup from a release name', async ({ page }) => {
  const problems = await open(page, '/activity/carlok/steady');
  await expect(page.locator('.activity-panel h3')).toHaveText([
    'Activity over time', 'Commit density', 'Commits against views and clones', 'Every commit', 'Around the clock', 'Weekday and hour', 'Active and quiet days',
    'Estimated hours per week', 'Session lengths', 'Lines added and removed', 'Commit size candles', 'Code size candles', 'Largest commits', 'Biggest days', 'Who did the work'
  ]);
  const chart = page.locator('.activity-panel', { hasText: 'Activity over time' }).locator('.activity-chart > div');
  await chart.scrollIntoViewIfNeeded();
  const area = (await chart.boundingBox())!;
  for (let x = area.x + 60; x < area.x + area.width - 20; x += 12) {
    await page.mouse.move(x, area.y + 150);
    if ((await chart.textContent())?.includes('Released:')) break;
  }
  await expect(chart).toContainText('Released: <img');
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
  expect(problems).toEqual([]);
});

test('the commits CSV holds exactly the commits on screen', async ({ page }) => {
  await open(page, '/activity/carlok/fresh?who=me,ai');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Commits CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('forgepulse-commits-carlok-fresh.csv');
  const { readFileSync } = await import('node:fs');
  const lines = readFileSync((await file.path())!, 'utf8').trim().split('\n');
  expect(lines).toHaveLength(6);
  expect(lines[0]).toContain('repository,oid,authored_at,who');
});

test('empty, unknown and phone-sized pages stay usable', async ({ page }) => {
  await open(page, '/activity/carlok/nope');
  await expect(page.getByText('not one of your public, active repositories')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(page.locator('.activity-chart canvas').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.route('**/api/v1/activity', (route) => route.fulfill({ json: { repositories: [{ ...repositories[0], commits: [] }] } }));
  await page.reload();
  await expect(page.getByText('No commits stored yet')).toBeVisible();
});
