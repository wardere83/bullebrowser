import { sanitizeAssistantText } from '@bullebrowser/agent-core/presentation';
import {
  type BriefQualification,
  QUALIFICATIONS_LABEL,
  QUALIFICATIONS_MORE,
  QUALIFICATIONS_UNKNOWN,
} from '../../shared/strategy-brief.js';

export function ApplicantQualifications({ qualifications, moreQualifications }: {
  qualifications: BriefQualification[];
  moreQualifications: boolean;
}) {
  return (
    <div className="mt-1.5" data-testid="applicant-qualifications">
      <p className="font-medium text-ink-primary">{QUALIFICATIONS_LABEL}</p>
      {qualifications.length ? (
        <ul className="ml-4 list-disc text-ink-secondary">
          {qualifications.map((rule, index) => (
            <li key={`${index}:${rule.sourceUrl}`}>
              {sanitizeAssistantText(rule.requirement)}{' '}
              <button type="button" className="text-primary underline" title={rule.sourceUrl}
                onClick={() => { void window.bullebrowser.tabs.create(rule.sourceUrl).catch(() => {}); }}>
                {rule.sourceLabel}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-ink-secondary">{QUALIFICATIONS_UNKNOWN}</p>}
      {moreQualifications && <p className="text-ink-secondary">{QUALIFICATIONS_MORE}</p>}
    </div>
  );
}
