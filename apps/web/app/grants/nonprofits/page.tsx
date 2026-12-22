import { GrantDashboard } from '@/components/grants/GrantDashboard';

export default function NonprofitGrantsPage() {
  return (
    <GrantDashboard
      audience="nonprofit"
      title="Grant opportunities for nonprofits"
      intro="Federal and state grants open to 501(c)(3) and other nonprofit organizations across the United States. Filter by location, funder, amount and closing date."
    />
  );
}
