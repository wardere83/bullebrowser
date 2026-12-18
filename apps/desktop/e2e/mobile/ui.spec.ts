import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const evidence = (name: string) =>
  fileURLToPath(new URL(`../../../../docs/mobile/evidence/${name}`, import.meta.url));

test('mobile Settings permission and connector controls (native bridge fixture, not a device test)', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let adult = false;
    const state = {
      browsing: false,
      files: false,
      externalApps: false,
      enabledConnectors: [] as string[],
      customConnectors: [] as unknown[],
      hasKeyAnthropic: false,
      hasKeyOpenai: false,
    };
    const mobileWindow = window as unknown as Record<string, unknown>;
    mobileWindow.androidBridge = {};
    mobileWindow.Capacitor = {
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
            'setConnectors',
            'setKey',
            'viewport',
            'browser',
          ]
            .map((name) => ({ name, rtype: 'promise' }))
            .concat([{ name: 'addListener', rtype: 'callback' }]),
        },
      ],
      nativeCallback: () => 'fixture-age-listener',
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
        if (method === 'removeListener') return;
        if (method === 'getState') return structuredClone(state);
        if (method === 'setAccess') {
          Object.assign(state, { [input.capability as string]: input.enabled });
          return;
        }
        if (method === 'setConnectors') {
          state.enabledConnectors = input.enabled as string[];
          state.customConnectors = input.custom as unknown[];
          return;
        }
        if (method === 'browser') return { tabs: [] };
        if (method === 'viewport') {
          mobileWindow.lastViewport = input;
          return;
        }
        throw new Error('No real device capability is available in this fixture.');
      },
    };
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('http://127.0.0.1:4174');
  await page.getByRole('button', { name: 'I am 18 or older', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your Assistant' })).toBeVisible();
  const emptyBrowser = page.locator('.browser-slot');
  const walkthrough = emptyBrowser.locator('video[aria-label="BulleBrowser browsing walkthrough"]');
  await expect(walkthrough).toBeVisible();
  await expect(walkthrough).toHaveAttribute('src', /bullebrowser-film\.mp4/);
  await expect(walkthrough).toHaveAttribute('playsinline', '');
  await expect(walkthrough).toHaveJSProperty('controls', false);
  await expect(walkthrough).toHaveJSProperty('muted', true);
  await expect(emptyBrowser.getByRole('button')).toHaveCount(0);
  await expect(emptyBrowser.getByText(/^(Candid|Grants\.gov|SBA)$/i)).toHaveCount(0);
  await expect
    .poll(() => walkthrough.evaluate((video: HTMLVideoElement) => video.currentTime))
    .toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(walkthrough).toHaveJSProperty('paused', true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(walkthrough).toHaveJSProperty('paused', false);
  await page.screenshot({ path: evidence('mobile-assistant-fixture.png'), fullPage: true });
  await page.getByRole('button', { name: 'Open Settings' }).click();
  const browsing = page.getByRole('checkbox', { name: /Browse websites/ });
  await expect(browsing).not.toBeChecked();
  await browsing.check();
  await expect(browsing).toBeChecked();
  await page.getByRole('searchbox', { name: 'Find a connector' }).fill('Microsoft');
  await expect(page.getByRole('checkbox', { name: /^Microsoft 365/ })).toBeVisible();
  await page.getByRole('checkbox', { name: /^Microsoft 365/ }).check();
  await page.getByRole('textbox', { name: 'Service name', exact: true }).fill('My workspace');
  await page.getByRole('textbox', { name: 'HTTPS website' }).fill('https://workspace.example.com');
  await page.getByRole('button', { name: 'Add connector', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Find a connector' }).fill('My workspace');
  const custom = page.getByRole('checkbox', { name: /My workspace/ });
  await expect(custom).not.toBeChecked();
  await custom.check();
  await expect(custom).toBeChecked();
  expect(
    await page.evaluate(
      () => (window as unknown as { lastViewport: { visible: boolean } }).lastViewport.visible,
    ),
  ).toBe(false);
  await page.screenshot({ path: evidence('mobile-settings-fixture.png'), fullPage: true });
  await page.getByRole('button', { name: 'Remove My workspace' }).click();
  await expect(custom).toHaveCount(0);
  await browsing.uncheck();
  await expect(browsing).not.toBeChecked();
});

test('opening Settings stops an in-flight assistant and keeps the native browser hidden (bridge fixture)', async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    let adult = false;
    const fixture = window as unknown as Record<string, unknown>;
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
            'viewport',
            'browser',
            'requestModel',
            'cancelModel',
          ]
            .map((name) => ({ name, rtype: 'promise' }))
            .concat([{ name: 'addListener', rtype: 'callback' }]),
        },
      ],
      nativeCallback: () => 'fixture-age-listener',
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
        if (method === 'removeListener') return;
        if (method === 'getState')
          return {
            browsing: true,
            files: false,
            externalApps: false,
            enabledConnectors: [],
            customConnectors: [],
            hasKeyAnthropic: true,
            hasKeyOpenai: true,
          };
        if (method === 'viewport') {
          fixture.lastViewport = input;
          return;
        }
        if (method === 'browser') {
          const tab = {
            id: 'tab',
            title: 'Official source',
            url: 'https://agency.gov/',
            active: true,
          };
          if (input.action === 'list') return { tabs: [tab] };
          if (input.action === 'switch') return { tab };
          return { value: { text: 'An official public source.' } };
        }
        if (method === 'requestModel') {
          fixture.requestStarted = true;
          fixture.requestCount = Number(fixture.requestCount ?? 0) + 1;
          return new Promise(() => {});
        }
        if (method === 'cancelModel') {
          fixture.requestStopped = true;
          return;
        }
        throw Error('Unsupported fixture method.');
      },
    };
  });
  await page.goto('http://127.0.0.1:4174');
  await page.getByRole('button', { name: 'I am 18 or older', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Your goal', exact: true })
    .fill('Summarize the current page');
  await page.locator('.composer').evaluate((form: HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  const sharing = page.getByRole('alertdialog');
  await expect(
    sharing.getByRole('heading', { name: 'Share this task with Anthropic?' }),
  ).toBeVisible();
  await expect(sharing).toContainText('conversation history');
  await expect(sharing).toContainText('signed-in websites');
  expect(
    await page.evaluate(() =>
      Number((window as unknown as { requestCount?: number }).requestCount ?? 0),
    ),
  ).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('anthropic-sharing-disclosure-fixture.png') });
  await sharing.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Your goal', exact: true })).toHaveValue(
    'Summarize the current page',
  );
  expect(
    await page.evaluate(() =>
      Number((window as unknown as { requestCount?: number }).requestCount ?? 0),
    ),
  ).toBe(0);
  await expect(sharing).toHaveCount(0);
  // Use a real pointer click after the dialog releases focus: focusing Start
  // must not move the composer and swallow the click before consent can reopen.
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(
    sharing.getByRole('heading', { name: 'Share this task with Anthropic?' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      Number((window as unknown as { requestCount?: number }).requestCount ?? 0),
    ),
  ).toBe(0);
  await sharing.getByRole('button', { name: 'Allow Anthropic', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { requestStarted: boolean }).requestStarted),
    )
    .toBe(true);
  expect(
    await page.evaluate(() => (window as unknown as { requestCount: number }).requestCount),
  ).toBe(1);
  await page.getByRole('button', { name: 'Open Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { requestStopped: boolean }).requestStopped),
    )
    .toBe(true);
  await expect(page.getByRole('button', { name: 'Stop current task' })).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { lastViewport: { visible: boolean } }).lastViewport.visible,
      ),
    )
    .toBe(false);
  await page.getByRole('button', { name: 'Back to assistant', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Your goal', exact: true })
    .fill('Keep this draft while opening Settings');
  await page.evaluate(() => {
    (document.querySelector('.composer') as HTMLFormElement).requestSubmit();
    (document.querySelector('[aria-label="Open Settings"]') as HTMLButtonElement).click();
  });
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to assistant', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Your goal', exact: true })).toHaveValue(
    'Keep this draft while opening Settings',
  );
  expect(
    await page.evaluate(() => (window as unknown as { requestCount: number }).requestCount),
  ).toBe(1);
  await page.getByRole('button', { name: 'Open Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Revoke AI sharing', exact: true })).toBeEnabled();
  await page.getByRole('combobox', { name: 'Assistant', exact: true }).selectOption('gpt-4o');
  await expect(page.getByRole('button', { name: 'Revoke AI sharing', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Back to assistant', exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(
    sharing.getByRole('heading', { name: 'Share this task with OpenAI?' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { requestCount: number }).requestCount),
  ).toBe(1);
  await page.screenshot({ path: testInfo.outputPath('openai-sharing-disclosure-fixture.png') });
  await sharing.getByRole('button', { name: 'Not now', exact: true }).click();
});

for (const status of ['notEligible', 'declined', 'unavailable'] as const) {
  test(`Apple age check keeps features blocked after ${status} (bridge fixture)`, async ({
    page,
  }, testInfo) => {
    await page.addInitScript((resultStatus) => {
      const fixture = window as unknown as Record<string, unknown>;
      fixture.androidBridge = {};
      fixture.featureCalls = 0;
      fixture.Capacitor = {
        PluginHeaders: [
          {
            name: 'MobileAgent',
            methods: [
              'getState',
              'getAgeEligibility',
              'requestAgeEligibility',
              'removeListener',
              'viewport',
              'browser',
              'requestModel',
            ]
              .map((name) => ({ name, rtype: 'promise' }))
              .concat([{ name: 'addListener', rtype: 'callback' }]),
          },
        ],
        nativeCallback: () => 'fixture-age-listener',
        nativePromise: async (_plugin: string, method: string) => {
          if (method === 'getState')
            return {
              browsing: true,
              files: false,
              externalApps: false,
              enabledConnectors: [],
              customConnectors: [],
              hasKeyAnthropic: true,
              hasKeyOpenai: false,
            };
          if (method === 'getAgeEligibility') return { status: 'required', method: 'apple' };
          if (method === 'requestAgeEligibility') return { status: resultStatus, method: 'apple' };
          if (method === 'viewport' || method === 'removeListener') return;
          fixture.featureCalls = Number(fixture.featureCalls) + 1;
          throw new Error('A blocked fixture must not use browsing or model features.');
        },
      };
    }, status);
    await page.goto('http://127.0.0.1:4174');
    await expect(page.getByRole('heading', { name: 'For adults 18 and older' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Privacy policy', exact: true })).toHaveAttribute(
      'href',
      'https://bullebrowser.com/privacy/',
    );
    await page.getByRole('button', { name: 'Check age eligibility', exact: true }).click();
    await expect(
      page.getByText(
        status === 'notEligible'
          ? 'Your age information does not confirm that you are 18 or older. BulleBrowser remains unavailable.'
          : status === 'declined'
            ? 'Age sharing was declined. BulleBrowser remains unavailable unless an adult age range is shared.'
            : 'We could not confirm adult eligibility. Check your account and connection, then try again.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your Assistant', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'I am 18 or older', exact: true })).toHaveCount(
      0,
    );
    expect(
      await page.evaluate(() => (window as unknown as { featureCalls: number }).featureCalls),
    ).toBe(0);
    await page.screenshot({ path: testInfo.outputPath(`age-${status}-fixture.png`) });
  });
}
