import {
  grantTools,
  type ApiTool,
  type GrantOpportunity,
  type OrganizationProfile,
  type SourcePage,
} from '@bullebrowser/agent-core';
import { addGrant, loadGrants } from './grants-store';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * The iPhone's save path for funding opportunities: the shared verifier, then
 * the on-device list. The funding scenario benchmark runs this same function.
 */
export function mobileGrantTools(options: {
  sources: () => ReadonlyMap<string, SourcePage>;
  stopped?: () => boolean;
  saved?: (list: GrantOpportunity[], grant: GrantOpportunity) => void;
  storage?: Storage;
  organization?: () => OrganizationProfile | undefined;
  now?: () => Date;
}): ApiTool[] {
  return grantTools({
    sources: options.sources,
    existing: () => loadGrants(options.storage),
    ...(options.organization ? { organization: options.organization } : {}),
    ...(options.now ? { now: options.now } : {}),
    save: (grant) => {
      if (options.stopped?.()) throw new Error('The task was stopped.');
      const list = addGrant(grant, options.storage);
      options.saved?.(list, grant);
    },
  });
}
