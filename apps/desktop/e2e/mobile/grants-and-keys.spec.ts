import { test, expect } from '@playwright/test';

// Bridge fixture, not a device test: the native plugin is simulated in the page.
test('saved grants open with every detail, both provider keys are managed, and the age check is not repeated', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const fixture = window as unknown as Record<string, unknown>;
    const state = {
      browsing: true,
      files: false,
      externalApps: false,
      enabledConnectors: [] as string[],
      customConnectors: [] as unknown[],
      hasKeyAnthropic: false,
      hasKeyOpenai: false,
    };
    fixture.calls = [] as unknown[];
    if (!localStorage.getItem('bullebrowser.mobile.grants.v1'))
      localStorage.setItem(
        'bullebrowser.mobile.grants.v1',
        JSON.stringify([
          {
            id: 'seattle foundation|youth opportunity fund|seattlefoundation org/youth',
            funder: 'Seattle Foundation',
            program: 'Youth Opportunity Fund',
            website: 'https://www.seattlefoundation.org/youth',
            sourceUrl: 'https://www.seattlefoundation.org/youth',
            eligibility: 'King County 501(c)(3) nonprofits serving youth ages 12–24.',
            amount: '$25,000 – $75,000',
            deadline: 'March 15, 2027',
            location: 'King County, Washington',
            focusAreas: 'Youth education and workforce',
            howToApply: 'Online application through the foundation portal.',
            contact: 'Not stated on the source page',
            notes: '',
            foundAt: '2026-12-04T18:00:00.000Z',
          },
        ]),
      );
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
            'setKey',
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
        (fixture.calls as unknown[]).push({ method, input });
        // Already verified on an earlier launch: the app opens straight to the workspace.
        if (method === 'getAgeEligibility' || method === 'requestAgeEligibility')
          return { status: 'eligible', method: 'selfDeclaration' };
        if (method === 'invalidateAgeEligibility')
          return { status: 'selfDeclarationRequired', method: 'selfDeclaration' };
        if (method === 'removeListener' || method === 'viewport' || method === 'cancelModel')
          return;
        if (method === 'getState') return structuredClone(state);
        if (method === 'setKey') {
          if (input.provider === 'openai') state.hasKeyOpenai = Boolean(input.key);
          else state.hasKeyAnthropic = Boolean(input.key);
          return;
        }
        if (method === 'browser') {
          const tab = {
            id: 'tab',
            title: 'Seattle Foundation',
            url: String(input.url ?? ''),
            active: true,
          };
          if (input.action === 'new') return { tab };
          return { tabs: [] };
        }
        throw Error('Unsupported fixture method.');
      },
    };
  });
  const calls = () =>
    page.evaluate(
      () =>
        (window as unknown as { calls: { method: string; input: Record<string, unknown> }[] })
          .calls,
    );

  await page.goto('http://127.0.0.1:4174');
  await expect(page.getByRole('heading', { name: 'Your Assistant' })).toBeVisible();
  await expect(page.getByText('For adults 18 and older')).toHaveCount(0);

  // Leaving and returning to the app does not repeat the age check.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('heading', { name: 'Your Assistant' })).toBeVisible();
  expect((await calls()).some((call) => call.method === 'invalidateAgeEligibility')).toBe(false);

  // Grants list → detail with funder, website, eligibility, amount, deadline.
  await page.getByRole('button', { name: 'Grants found: 1' }).click();
  await expect(page.getByRole('heading', { name: 'Grants found' })).toBeVisible();
  await page.getByRole('button', { name: /Youth Opportunity Fund/ }).click();
  const detail = page.locator('.grant-detail');
  await expect(detail.getByRole('heading', { name: 'Youth Opportunity Fund' })).toBeVisible();
  for (const text of [
    'Seattle Foundation',
    'seattlefoundation.org/youth',
    'King County 501(c)(3) nonprofits serving youth ages 12–24.',
    '$25,000 – $75,000',
    'March 15, 2027',
    'Online application through the foundation portal.',
  ])
    await expect(detail).toContainText(text);
  await detail.getByRole('button', { name: 'Open website' }).click();
  await expect(page.getByRole('heading', { name: 'Your Assistant' })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await calls()).find((call) => call.method === 'browser' && call.input.action === 'new')
          ?.input.url,
    )
    .toBe('https://www.seattlefoundation.org/youth');

  // Saving the other provider’s key must not change the assistant without an explicit selection.
  await page.getByRole('button', { name: 'Open Settings' }).click();
  await expect(page.getByRole('heading', { name: 'AI provider keys' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Anthropic key' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OpenAI key' })).toBeVisible();
  const assistant = page.getByRole('combobox', { name: /^Assistant/ });
  const selectedBeforeSaving = await assistant.inputValue();
  expect(selectedBeforeSaving).not.toBe('gpt-4o');
  await page.getByLabel('OpenAI API key').fill('sk-proj-test-placeholder-not-a-real-key');
  await page
    .locator('.provider-key')
    .filter({ hasText: 'OpenAI key' })
    .getByRole('button', { name: 'Save key' })
    .click();
  await expect(page.locator('.provider-key').filter({ hasText: 'OpenAI key' })).toContainText(
    'Saved',
  );
  await expect(assistant).toHaveValue(selectedBeforeSaving);
  await assistant.selectOption('gpt-4o');
  await expect(assistant).toHaveValue('gpt-4o');
  expect((await calls()).filter((call) => call.method === 'setKey')).toEqual([
    {
      method: 'setKey',
      input: { provider: 'openai', key: 'sk-proj-test-placeholder-not-a-real-key' },
    },
  ]);
  expect((await calls()).some((call) => call.method === 'invalidateAgeEligibility')).toBe(false);
  await expect(page.getByText('For adults 18 and older')).toHaveCount(0);
});
