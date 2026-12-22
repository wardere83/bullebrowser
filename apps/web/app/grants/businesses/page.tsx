import { GrantDashboard } from '@/components/grants/GrantDashboard';

export default function BusinessGrantsPage() {
  return (
    <GrantDashboard
      audience="business"
      title="Grant opportunities for businesses"
      intro="Federal and state grants, contracts and procurement notices open to small businesses and for profit companies across the United States. Filter by location, funder, amount and closing date."
    />
  );
}
