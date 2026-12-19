import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const evidence = (name: string) =>
  fileURLToPath(new URL(`../../../../docs/mobile/evidence/${name}`, import.meta.url));

/** Exercises the web/native rectangle contract; it does not render a native WebView. */
async function activeWebsiteFixture(page: Page, platform: 'ios' | 'android' = 'ios') {
  await page.addInitScript((devicePlatform) => {
    const fixture = window as unknown as Record<string, unknown>;
    if (devicePlatform === 'ios') {
      fixture.webkit = { messageHandlers: { bridge: { postMessage: () => {} } } };
    } else fixture.androidBridge = {};
    const tabs = [
      {
        id: 'source',
        active: true,
        title: 'Official funding source with a long page title',
        url: 'https://agency.gov/',
      },
      {
        id: 'second',
        active: false,
        title: 'Another source with a long page title',
        url: 'https://agency.gov/other',
      },
    ];
    fixture.Capacitor = {
      PluginHeaders: [
        {
          name: 'MobileAgent',
          methods: [
            'getState',
            'getAgeEligibility',
            'requestAgeEligibility',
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
      nativeCallback: () => 'website-fixture-listener',
      nativePromise: async (_plugin: string, method: string, input: Record<string, unknown>) => {
        if (method === 'getAgeEligibility' || method === 'requestAgeEligibility')
          return {
            status: 'eligible',
            method: devicePlatform === 'ios' ? 'apple' : 'selfDeclaration',
          };
        if (method === 'removeListener' || method === 'invalidateAgeEligibility') return;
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
          if (input.action === 'list') return { tabs };
          if (input.action === 'switch') {
            for (const tab of tabs) tab.active = tab.id === input.tabId;
            return { tab: tabs.find((tab) => tab.active) };
          }
          return { value: { text: 'Public funding information.' } };
        }
        if (method === 'requestModel') {
          fixture.requestStarted = true;
          return new Promise(() => {});
        }
        if (method === 'cancelModel') {
          fixture.requestStopped = true;
          return;
        }
        throw new Error('Unsupported website fixture operation.');
      },
    };
  }, platform);
  await page.goto('http://127.0.0.1:4174');
  // Refresh retained native tabs through the address bar, as a returning user
  // can do. This fixture starts with eligibility already confirmed.
  const address = page.getByRole('textbox', { name: 'Website address or search', exact: true });
  await address.focus();
  await expect(page.locator('.browser-slot.has-tabs')).toBeVisible();
  await address.blur();
}

for (const platform of ['ios', 'android'] as const) {
  test(`${platform} website workspace fits phone sizes and expands without losing the draft (bridge fixture)`, async ({
    page,
  }) => {
    await activeWebsiteFixture(page, platform);
    const goal = page.getByRole('textbox', { name: 'Your goal', exact: true });
    await goal.fill('Keep this draft while viewing the website');
    await goal.blur();
    for (const size of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 844, height: 390 },
      { width: 768, height: 1024 },
    ]) {
      await page.setViewportSize(size);
      const slot = page.locator('.browser-slot.has-tabs');
      await expect.poll(async () => (await slot.boundingBox())?.height ?? 0).toBeGreaterThan(90);
      const normal = (await slot.boundingBox())!;
      await expect
        .poll(() =>
          page.evaluate(() => {
            const rect = document.querySelector('.browser-slot')!.getBoundingClientRect();
            const native = (
              window as unknown as {
                lastViewport: {
                  x: number;
                  y: number;
                  width: number;
                  height: number;
                  visible: boolean;
                };
              }
            ).lastViewport;
            return (
              native?.visible &&
              Math.abs(native.x - rect.x) < 1 &&
              Math.abs(native.y - rect.y) < 1 &&
              Math.abs(native.width - rect.width) < 1 &&
              Math.abs(native.height - rect.height) < 1
            );
          }),
        )
        .toBe(true);
      expect(normal.x).toBeGreaterThanOrEqual(0);
      expect(normal.x + normal.width).toBeLessThanOrEqual(size.width + 1);
      expect(normal.y + normal.height).toBeLessThanOrEqual(size.height + 1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);

      await page.getByRole('button', { name: 'Expand website', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Show assistant', exact: true })).toBeVisible();
      await expect
        .poll(async () => {
          const rect = await slot.boundingBox();
          return rect ? rect.width * rect.height : 0;
        })
        .toBeGreaterThan(normal.width * normal.height * 1.2);
      const expanded = (await slot.boundingBox())!;
      expect(expanded.y + expanded.height).toBeLessThanOrEqual(size.height + 1);
      await page.getByRole('button', { name: 'Show assistant', exact: true }).click();
      await expect(goal).toBeVisible();
      await expect(goal).toHaveValue('Keep this draft while viewing the website');
    }
    await page.getByRole('button', { name: 'Open Settings', exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { lastViewport: { visible: boolean } }).lastViewport.visible,
        ),
      )
      .toBe(false);
  });
}

test('expanded website retains the running task, visible Stop control, and privacy review (bridge fixture)', async ({
  page,
}) => {
  await activeWebsiteFixture(page);
  await page
    .getByRole('textbox', { name: 'Your goal', exact: true })
    .fill('Summarize the active source');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const sharing = page.getByRole('alertdialog');
  await expect(sharing).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { lastViewport: { visible: boolean } }).lastViewport.visible,
      ),
    )
    .toBe(false);
  await sharing.getByRole('button', { name: 'Allow Anthropic', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { requestStarted?: boolean }).requestStarted),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Expand website', exact: true }).click();
  const stop = page.getByRole('button', { name: 'Stop current task', exact: true });
  await expect(stop).toBeVisible();
  const stopBox = (await stop.boundingBox())!;
  expect(stopBox.height).toBeGreaterThanOrEqual(44);
  expect(stopBox.width).toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(
      () => (window as unknown as { requestStopped?: boolean }).requestStopped ?? false,
    ),
  ).toBe(false);
  await stop.click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { requestStopped?: boolean }).requestStopped),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Show assistant', exact: true }).click();
  await expect(page.locator('.activity')).toContainText('Stopped.');
});

test('iPhone keyboard viewport keeps the composer clear of the native website (bridge fixture)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await activeWebsiteFixture(page);
  const goal = page.getByRole('textbox', { name: 'Your goal', exact: true });
  await goal.focus();
  // A desktop browser does not summon an iPhone keyboard. Model the resulting
  // visual-viewport resize explicitly; the native WebView itself is not mocked
  // into the DOM, so assert its reserved rectangle as well as the composer.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 400 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect
    .poll(() =>
      page.locator('.composer').evaluate((form) => form.getBoundingClientRect().bottom <= 401),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const native = (
          window as unknown as { lastViewport: { y: number; height: number; visible: boolean } }
        ).lastViewport;
        const composer = document.querySelector('.composer')!.getBoundingClientRect();
        return (
          !native.visible ||
          native.height === 0 ||
          (native.y + native.height <= composer.top + 1 && native.y + native.height <= 401)
        );
      }),
    )
    .toBe(true);
  expect(
    await goal.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
  ).toBeGreaterThanOrEqual(16);
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, 'height');
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await goal.blur();
  await expect
    .poll(async () => (await page.locator('.browser-slot.has-tabs').boundingBox())?.height ?? 0)
    .toBeGreaterThan(90);
});

test('Android resized keyboard keeps the composer inside the visible window (bridge fixture)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await activeWebsiteFixture(page, 'android');
  const goal = page.getByRole('textbox', { name: 'Your goal', exact: true });
  await goal.fill('Keep this draft with the keyboard open');
  // Android adjustResize changes both layout and visual viewport height.
  await page.setViewportSize({ width: 390, height: 400 });
  await expect
    .poll(() =>
      page.locator('.composer').evaluate((form) => form.getBoundingClientRect().bottom <= 401),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(
        () => !(window as unknown as { lastViewport: { visible: boolean } }).lastViewport.visible,
      ),
    )
    .toBe(true);
  await expect(goal).toBeInViewport();
  // Rotating with the keyboard open must preserve the unobscured baseline.
  await page.setViewportSize({ width: 844, height: 180 });
  await expect
    .poll(() =>
      page.locator('.composer').evaluate((form) => form.getBoundingClientRect().bottom <= 181),
    )
    .toBe(true);
  await expect(goal).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await goal.blur();
  await expect(page.locator('.browser-slot.has-tabs')).toBeVisible();
  await expect(goal).toHaveValue('Keep this draft with the keyboard open');
});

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
