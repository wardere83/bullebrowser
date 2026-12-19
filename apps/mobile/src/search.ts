import { browserSearch, webSearchTool } from '@bullebrowser/agent-core';
import type { MobileRuntime } from './runtime';

/** Use the visible mobile tab for discovery without requiring a search API key. */
export function mobileSearchTool(runtime: MobileRuntime, signal: AbortSignal) {
  return webSearchTool({
    signal,
    browserSearch: browserSearch({
      runtime,
      signal,
      activeTabId: () => runtime.activeTabId,
      directNavigationOnly: true,
    }),
  });
}
