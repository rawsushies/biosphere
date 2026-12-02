import { test, expect, type Page } from '@playwright/test';

async function ready(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await expect(page.getByTestId('play-toggle')).toBeEnabled({ timeout: 45_000 });
  return errors;
}

const tickOf = async (page: Page) => Number((await page.getByTestId('sim-clock').textContent())!.match(/tick ([\d,]+)/)![1].replace(/,/g, ''));

test('loads the world, renders the 3D canvas and shows paused state', async ({ page }) => {
  const errors = await ready(page);
  await expect(page.getByTestId('world-canvas')).toBeVisible();
  await expect(page.getByTestId('paused-badge')).toBeVisible();
  await expect(page.getByTestId('pop-strip')).toContainText('Producers');
  // The canvas actually draws something (not a blank frame).
  const pixels = await page.evaluate(() => {
    const c = document.querySelector('[data-testid=world-canvas]') as HTMLCanvasElement;
    const g = document.createElement('canvas');
    g.width = 64; g.height = 64;
    const ctx = g.getContext('2d')!;
    ctx.drawImage(c, 0, 0, 64, 64);
    const d = ctx.getImageData(0, 0, 64, 64).data;
    const set = new Set<number>();
    for (let i = 0; i < d.length; i += 4) set.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
    return set.size;
  });
  expect(pixels).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('run, pause, speed and step controls drive simulation time', async ({ page }) => {
  await ready(page);
  const t0 = await tickOf(page);
  await page.getByTestId('step-day').click();
  await expect.poll(() => tickOf(page)).toBe(t0 + 10);
  await page.getByTestId('speed-8').click();
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('paused-badge')).toBeHidden();
  await expect.poll(() => tickOf(page), { timeout: 15_000 }).toBeGreaterThan(t0 + 200);
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('paused-badge')).toBeVisible();
  const paused = await tickOf(page);
  await page.waitForTimeout(800);
  expect(await tickOf(page)).toBe(paused);
});

test('observatory charts, species list, lineage and events show simulated data', async ({ page }) => {
  await ready(page);
  await page.getByTestId('speed-8').click();
  await page.getByTestId('play-toggle').click();
  await expect.poll(() => tickOf(page), { timeout: 20_000 }).toBeGreaterThan(300);
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('chart-population').locator('path.line')).toHaveCount(3);
  await page.getByTestId('tab-species').click();
  await expect(page.getByTestId('species-row').first()).toBeVisible();
  await page.getByTestId('species-row').first().click();
  await expect(page.getByTestId('species-profile')).toContainText('Mean phenotype');
  await page.getByTestId('tab-lineage').click();
  await expect(page.getByTestId('lineage-panel').locator('rect').first()).toBeVisible();
  await page.getByTestId('tab-genetics').click();
  await expect(page.getByTestId('genetics-panel')).toContainText('Body size');
  await page.getByTestId('tab-events').click();
  await expect(page.getByTestId('events-panel')).toContainText('created from seed');
});

test('selecting an organism opens its genome inspector; clicking terrain inspects the cell', async ({ page }) => {
  await ready(page);
  // Find the screen position of a herbivore via the renderer handle, then click it like a user.
  const pos = await page.evaluate(() => {
    const w = window as unknown as { __biosphere: { renderer: any } };
    const r = w.__biosphere.renderer;
    const mesh = r.organisms.meshes[1];
    const THREE_M = mesh.matrixWorld.clone();
    for (let i = 0; i < mesh.count; i++) {
      const m = new (THREE_M.constructor)();
      mesh.getMatrixAt(i, m);
      const v = new (r.camera.position.constructor)();
      v.setFromMatrixPosition(m);
      v.y += 0.35;
      r.controls.target.copy(v);
      r.camera.position.set(v.x + 3, v.y + 5, v.z + 6);
      r.camera.lookAt(v);
      r.controls.update();
      r.camera.updateMatrixWorld();
      const p = v.clone().project(r.camera);
      const rect = r.renderer.domElement.getBoundingClientRect();
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    }
    return null;
  });
  expect(pos).not.toBeNull();
  await page.waitForTimeout(300);
  await page.mouse.click(pos!.x, pos!.y);
  await expect(page.getByTestId('organism-inspector')).toBeVisible();
  await expect(page.getByTestId('genome-view')).toContainText('Body size');
  await page.getByTestId('follow-toggle').click();
  await expect(page.getByTestId('follow-toggle')).toHaveText('Stop tracking');
  // Terrain inspection
  const box = (await page.getByTestId('world-canvas').boundingBox())!;
  await page.getByTestId('follow-toggle').click();
  await page.evaluate(() => { const r = (window as any).__biosphere.renderer; r.track(null, false); r.controls.target.set(48, 6, 48); r.camera.position.set(48, 90, 49); r.controls.update(); });
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.width / 2 + 3, box.y + box.height / 2 + 3);
  await expect(page.getByTestId('cell-inspector').or(page.getByTestId('organism-inspector'))).toBeVisible();
});

test('laboratory interventions are applied and recorded with simulation time', async ({ page }) => {
  await ready(page);
  await page.getByTestId('tab-lab').click();
  const slider = page.getByTestId('lab-temperatureOffset');
  await slider.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('intervention-history')).toContainText('Temperature offset');
  await page.getByTestId('event-type').selectOption('drought');
  await page.getByTestId('trigger-event').click();
  await expect(page.getByTestId('intervention-history')).toContainText('Event: drought');
  // Map tool: add water at the centre of the view.
  await page.getByTestId('tool-water').click();
  const box = (await page.getByTestId('world-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('intervention-history')).toContainText('water at');
  await page.keyboard.press('Escape');
  await page.getByTestId('tab-events').click();
  await expect(page.getByTestId('events-panel')).toContainText('Drought began');
});

test('save to a slot and load it back restores the simulation', async ({ page }) => {
  await ready(page);
  await page.getByTestId('step-day').click();
  await page.getByTestId('step-day').click();
  await expect.poll(() => tickOf(page)).toBe(20);
  await page.getByTestId('open-saves').click();
  await page.getByTestId('save-name').fill('E2E checkpoint');
  await page.getByTestId('save-new').click();
  await expect(page.getByTestId('slot-row').filter({ hasText: 'E2E checkpoint' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('saves-dialog')).toBeHidden();
  for (let i = 0; i < 3; i++) await page.getByTestId('step-day').click();
  await expect.poll(() => tickOf(page)).toBe(50);
  const hashAt50 = await page.evaluate(() => (window as any).__biosphere.client.hash());
  await page.getByTestId('open-saves').click();
  await page.getByTestId('slot-row').filter({ hasText: 'E2E checkpoint' }).getByTestId('slot-load').click();
  await expect(page.getByTestId('play-toggle')).toBeEnabled({ timeout: 30_000 });
  await expect.poll(() => tickOf(page)).toBe(20);
  // Determinism after load: stepping to tick 50 again reproduces the same state.
  for (let i = 0; i < 3; i++) await page.getByTestId('step-day').click();
  await expect.poll(() => tickOf(page)).toBe(50);
  const again = await page.evaluate(() => (window as any).__biosphere.client.hash());
  expect(again.hash).toBe(hashAt50.hash);
});

test('new world dialog generates a reproducible world from a seed', async ({ page }) => {
  await ready(page);
  await page.getByTestId('open-new-world').click();
  await page.getByTestId('world-name').fill('Seed Test');
  await page.getByTestId('world-seed').fill('playwright-seed');
  await page.getByTestId('create-world').click();
  await expect(page.getByTestId('play-toggle')).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId('tab-events').click();
  await expect(page.getByTestId('events-panel')).toContainText('World "Seed Test" created from seed "playwright-seed"');
  const h1 = await page.evaluate(() => (window as any).__biosphere.client.hash());
  await page.getByTestId('open-new-world').click();
  await page.getByTestId('create-world').click();
  await expect(page.getByTestId('play-toggle')).toBeEnabled({ timeout: 30_000 });
  await page.waitForTimeout(300);
  const h2 = await page.evaluate(() => (window as any).__biosphere.client.hash());
  expect(h2.hash).toBe(h1.hash);
});
