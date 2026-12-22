import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata({
  title: 'Grants for nonprofits',
  description:
    'Live U.S. grant opportunities open to 501(c)(3) and other nonprofit organizations, with breakdowns by location, funder, amount and closing date.',
  path: '/grants/nonprofits/',
});

export default function NonprofitGrantsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
