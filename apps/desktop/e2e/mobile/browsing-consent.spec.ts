import { test, expect } from '@playwright/test';

// Browsing is on after install; if the user later turns it off, Start asks once instead of
// bouncing to Settings, and nothing is enabled or sent to a provider without explicit approval.
test('Start with browsing turned off asks to turn it on and respects Decline (bridge fixture, not a device test)', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let adult = false;
    const fixture = window as unknown as Record<string, unknown>;
    const state = {
      browsing: false,
      files: false,
      externalApps: false,
      enabledConnectors: [] as string[],
      customConnectors: [] as unknown[],
      hasKeyAnthropic: true,
      hasKeyOpenai: false,
    };
    fixture.accessChanges = [] as unknown[];
    fixture.requestCount = 0;
    fixture.androidBridge = {};
    fixture.Capacitor = {
      PluginHeaders: [
        {
          name: 'MobileAgent',
          methods: [
            'getState',
            'getAgeEligibility',
            'requestAgeEligibility',
            'declareAdult',
            'invalidateAgeEligibility',
            'removeListener',
            'setAccess',
            'viewport',
            'browser',
            'requestModel',
            'cancelModel',
          ]
            .map((name) => ({ name, rtype: 'promise' }))
            .concat([{ name: 'addListener', rtype: 'callback' }]),
        },
      ],
      nativeCallback: () => 'fixture-listener',
      nativePromise: async (_plugin: string, method: string, input: Record<string, unknown>) => {
        if (method === 'getAgeEligibility' || method === 'requestAgeEligibility')
          return {
            status: adult ? 'eligible' : 'selfDeclarationRequired',
            method: 'selfDeclaration',
          };
        if (method === 'declareAdult') {
          adult = input.isAdult === true;
          return { status: adult ? 'eligible' : 'notEligible', method: 'selfDeclaration' };
        }
        if (method === 'invalidateAgeEligibility') {
          adult = false;
          return { status: 'selfDeclarationRequired', method: 'selfDeclaration' };
        }
        if (method === 'removeListener' || method === 'viewport' || method === 'cancelModel')
          return;
        if (method === 'getState') return structuredClone(state);
        if (method === 'setAccess') {
          (fixture.accessChanges as unknown[]).push(input);
          Object.assign(state, { [input.capability as string]: input.enabled });
          return;
        }
        if (method === 'browser') return { tabs: [] };
        if (method === 'requestModel') {
          fixture.requestCount = Number(fixture.requestCount) + 1;
          return new Promise(() => {});
        }
        throw Error('Unsupported fixture method.');
      },
    };
  });
  const accessChanges = () =>
    page.evaluate(() => (window as unknown as { accessChanges: unknown[] }).accessChanges);
  const requestCount = () =>
    page.evaluate(() => (window as unknown as { requestCount: number }).requestCount);

  await page.goto('http://127.0.0.1:4174');
  await page.getByRole('button', { name: 'I am 18 or older', exact: true }).click();
  const goal = page.getByRole('textbox', { name: 'Your goal', exact: true });
  await goal.fill('Find youth education grants in Washington State');

  // Decline: nothing is enabled, nothing is sent, the draft stays, and we stay on the assistant.
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('open and read websites');
  await dialog.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').first()).toContainText('Browsing is off');
  await expect(page.getByRole('heading', { name: 'Your Assistant' })).toBeVisible();
  await expect(goal).toHaveValue('Find youth education grants in Washington State');
  expect(await accessChanges()).toEqual([]);
  expect(await requestCount()).toBe(0);

  // Approve: browsing is turned on, then AI sharing is still asked separately before any request.
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog).toContainText('open and read websites');
  await dialog.getByRole('button', { name: 'Approve this action', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Share this task with Anthropic?' }),
  ).toBeVisible();
  expect(await accessChanges()).toEqual([{ capability: 'browsing', enabled: true }]);
  expect(await requestCount()).toBe(0);
  await dialog.getByRole('button', { name: 'Not now', exact: true }).click();
  expect(await requestCount()).toBe(0);

  // Once on, Start goes straight to the AI-sharing question.
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Share this task with Anthropic?' }),
  ).toBeVisible();
  expect(await accessChanges()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Not now', exact: true }).click();
});
