import { grantTools, ToolError, type ApiTool, type GrantOpportunity, type OrganizationProfile, type SourcePage } from '@bullebrowser/agent-core';
import { grantSourceUrl } from '../../shared/grant-sources.js';

/**
 * The desktop's save path for funding opportunities: the shared verifier, then
 * the desktop library. The funding scenario benchmark runs this same function.
 */
export function desktopGrantTools(options: {
  sources: () => ReadonlyMap<string, SourcePage>;
  list: () => GrantOpportunity[];
  save: (grant: GrantOpportunity) => void;
  aborted?: () => boolean;
  organization?: () => OrganizationProfile | undefined;
  now?: () => Date;
}): ApiTool[] {
  return grantTools({
    sources: options.sources,
    existing: options.list,
    ...(options.organization ? { organization: options.organization } : {}),
    ...(options.now ? { now: options.now } : {}),
    save: (grant) => {
      if (options.aborted?.()) throw new Error('cancelled');
      // Signed or private links are never stored, even when the verifier accepts the page.
      if (!grantSourceUrl(grant.sourceUrl) || !grantSourceUrl(grant.website)) {
        throw new ToolError('VALIDATION_ERROR', 'Read the official opportunity page in this task before saving it to Grants.');
      }
      options.save(grant);
    },
  });
}
