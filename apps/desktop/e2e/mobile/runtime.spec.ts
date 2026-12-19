import { test, expect, type Page } from '@playwright/test';
import { MobileRuntime } from '../../../mobile/src/runtime';
import type { NativeMobile } from '../../../mobile/src/native';

function runtimeFor(page: Page) {
  const native = {
    browser: async (input: { action: string; script?: string }) => {
      const tab = { id: 'tab', active: true, title: 'Grant portal', url: 'https://agency.gov/' };
      if (input.action === 'list') return { tabs: [tab] };
      if (input.action === 'switch') return { tab };
      if (input.action === 'evaluate')
        return {
          value: await page.evaluate(async (script) => {
            const execute = new Function(`return (async()=>{${script}})()`);
            return await execute();
          }, input.script!),
        };
      throw Error('Unsupported fixture operation.');
    },
  } as unknown as NativeMobile;
  return new MobileRuntime(
    native,
    async () => false,
    new AbortController().signal,
    async () => {},
  );
}

async function pointerBounds(page: Page) {
  return page.locator('#__bb_agent_cursor__ .ptr').boundingBox();
}

test('mobile adapter executes the real shared page scripts against HTML', async ({ page }) => {
  await page.setContent(
    '<main><h1>Official grant portal</h1><p>Applications close on December 15.</p><form><label>Name<input name="name"></label><label>Email<input type="email" name="email"></label><label>Program<select><option>Health</option><option>Education</option></select></label><button>Submit application</button></form><a href="https://agency.gov/opportunity">Official source</a></main>',
  );
  await page.evaluate(() => {
    document.querySelector('form')!.addEventListener('submit', (event) => {
      event.preventDefault();
      document.body.dataset.submitted = 'yes';
    });
  });
  const runtime = runtimeFor(page);
  await runtime.presentAction('tab');
  await expect(page.locator('#__bb_agent_cursor__')).toHaveCount(1);
  expect((await runtime.readPage('tab')).text).toContain('Applications close');
  expect((await runtime.listLinks('tab'))[0]!.href).toBe('https://agency.gov/opportunity');
  const found = await runtime.findElements('tab');
  expect(found.elements.join('\n')).toContain('Name');
  await runtime.type('tab', 'Name', 'Example organization');
  expect(await page.getByLabel('Name').inputValue()).toBe('Example organization');
  await runtime.selectOption('tab', 'Program', 'Education');
  expect(await page.getByLabel('Program').inputValue()).toBe('Education');
  const facts = await runtime.inspectTarget('tab', 'Submit application');
  expect(facts.submitsForm).toBe(true);
  const preview = await runtime.previewAction('tab', 'Submit application');
  expect(preview.fields).toEqual(
    expect.arrayContaining([{ label: 'Name', value: 'Example organization' }]),
  );
  expect(
    await runtime.checkPermission('tab', 'full', { action: 'Submit application', preview }),
  ).toBe('denied');
  expect(await page.evaluate(() => document.body.dataset.submitted)).toBeUndefined();
  expect((await runtime.extract('tab', {})).data).toHaveProperty('document');
});

test('shows the destination and moves the phone pointer before an offscreen click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 360 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setContent(
    '<style>body{margin:0;min-height:1600px}h1{margin:12px;font-size:20px}button{position:absolute;top:1200px;left:24px;width:300px;height:48px}</style><h1>Grant portal</h1><button>Apply now</button>',
  );
  await page.evaluate(() => {
    document.querySelector('button')!.addEventListener('click', () => {
      const host = document.getElementById('__bb_agent_cursor__')!;
      const rect = host.shadowRoot!.querySelector('.ptr')!.getBoundingClientRect();
      document.body.dataset.pointerAtClick = JSON.stringify({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
      document.body.dataset.clicked = 'yes';
    });
  });
  const runtime = runtimeFor(page);
  await runtime.presentAction('tab');
  const before = await pointerBounds(page);
  const clicking = runtime.click('tab', 'Apply now');
  await expect(page.locator('#__bb_agent_cursor__ .mobile-destination')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
  expect(await page.evaluate(() => document.body.dataset.clicked)).toBeUndefined();
  await expect.poll(async () => (await pointerBounds(page))!.y).not.toBe(before!.y);
  await clicking;
  expect(await page.evaluate(() => document.body.dataset.clicked)).toBe('yes');
  const atClick = JSON.parse((await page.evaluate(() => document.body.dataset.pointerAtClick))!);
  expect(atClick.x).toBeGreaterThanOrEqual(0);
  expect(atClick.y).toBeGreaterThanOrEqual(0);
  expect(atClick.x + atClick.width).toBeLessThanOrEqual(375);
  expect(atClick.y + atClick.height).toBeLessThanOrEqual(360);
  const target = await page.getByRole('button', { name: 'Apply now' }).boundingBox();
  expect(atClick.y).toBeGreaterThanOrEqual(target!.y - 4);
  expect(atClick.y).toBeLessThanOrEqual(target!.y + target!.height);
});

test('keeps the cursor inside a short viewport for tall and edge targets with reduced motion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 220 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setContent(
    '<style>body{margin:0;transform:translateZ(0)}h1{margin:0;width:700px;height:1000px}button{position:fixed;right:0;bottom:0;width:30px;height:20px}</style><h1>Long funding page</h1><button>Go</button>',
  );
  const runtime = runtimeFor(page);
  await runtime.presentAction('tab');
  const headingPointer = await pointerBounds(page);
  expect(headingPointer!.x).toBeGreaterThanOrEqual(0);
  expect(headingPointer!.y).toBeGreaterThanOrEqual(0);
  expect(headingPointer!.x + headingPointer!.width).toBeLessThanOrEqual(320);
  expect(headingPointer!.y + headingPointer!.height).toBeLessThanOrEqual(220);
  expect(
    await page
      .locator('#__bb_agent_cursor__')
      .evaluate((host) => host.parentElement === document.documentElement),
  ).toBe(true);
  await runtime.click('tab', 'Go');
  const edgePointer = await pointerBounds(page);
  expect(edgePointer!.x).toBeGreaterThanOrEqual(0);
  expect(edgePointer!.y).toBeGreaterThanOrEqual(0);
  expect(edgePointer!.x + edgePointer!.width).toBeLessThanOrEqual(320);
  expect(edgePointer!.y + edgePointer!.height).toBeLessThanOrEqual(220);
  expect(
    await page.evaluate(() => {
      const state = window as unknown as { __bbGlideEnd: number };
      return state.__bbGlideEnd <= Date.now();
    }),
  ).toBe(true);
  await page.setViewportSize({ width: 220, height: 160 });
  await expect
    .poll(async () => {
      const rect = await pointerBounds(page);
      return (
        rect!.x >= 0 &&
        rect!.y >= 0 &&
        rect!.x + rect!.width <= 220 &&
        rect!.y + rect!.height <= 160
      );
    })
    .toBe(true);
});

test('presents the selected field and focused submit control before changing the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await page.setContent(
    '<style>body{margin:0;min-height:1400px}form{position:absolute;top:1000px;left:20px}select,button{display:block;min-height:44px}</style><form><label>Program<select><option>Health</option><option>Education</option></select></label><button>Submit</button></form>',
  );
  await page.evaluate(() => {
    document.querySelector('select')!.addEventListener('change', () => {
      document.body.dataset.changePointer = String(
        Boolean(document.getElementById('__bb_agent_cursor__')?.shadowRoot?.querySelector('.ptr')),
      );
    });
    document.querySelector('form')!.addEventListener('submit', (event) => {
      event.preventDefault();
      document.body.dataset.submitted = 'yes';
    });
  });
  const runtime = runtimeFor(page);
  await runtime.selectOption('tab', 'Program', 'Education');
  expect(await page.getByLabel('Program').inputValue()).toBe('Education');
  expect(await page.evaluate(() => document.body.dataset.changePointer)).toBe('true');
  await page.getByRole('button', { name: 'Submit' }).focus();
  await runtime.pressKey('tab', 'Enter');
  expect(await page.evaluate(() => document.body.dataset.submitted)).toBe('yes');
  await expect(page.locator('#__bb_agent_cursor__ .label')).toHaveText('Press Enter');
});

test('keeps the cursor and its label legible when the website is zoomed', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await page.setContent(
    '<style>body{margin:0;min-height:1400px}h1{height:100px;margin:0}select{height:44px}</style><h1>Grant portal</h1><label>Program<select><option>Health</option><option>Education</option></select></label>',
  );
  const runtime = runtimeFor(page);
  await runtime.presentAction('tab');
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport!.scale)).toBe(2);
    await runtime.selectOption('tab', 'Program', 'Education');
    const scale = await page.evaluate(() => window.visualViewport!.scale);
    const pointer = await pointerBounds(page);
    expect(pointer!.width * scale).toBeCloseTo(28, 1);
    expect(
      await page
        .locator('#__bb_agent_cursor__ .label')
        .evaluate(
          (label) =>
            Number.parseFloat(getComputedStyle(label).fontSize) * window.visualViewport!.scale,
        ),
    ).toBeCloseTo(13, 1);
    expect(await page.getByLabel('Program').inputValue()).toBe('Education');
  } finally {
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
    await session.detach();
  }
});

test('repeated tool presentation preserves the page position between downward scrolls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await page.setContent(
    '<style>body{margin:0;min-height:4000px}h1{margin:0}</style><h1>Grant portal</h1><main>Long funding page</main>',
  );
  const runtime = runtimeFor(page);
  await runtime.presentAction('tab');
  await runtime.scroll('tab', { direction: 'down', amount: 600 });
  const first = await page.evaluate(() => window.scrollY);
  await runtime.presentAction('tab');
  expect(await page.evaluate(() => window.scrollY)).toBe(first);
  await runtime.scroll('tab', { direction: 'down', amount: 600 });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(first + 500);
});
