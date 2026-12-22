import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata({
  title: 'Grants for businesses',
  description:
    'Live U.S. grant and procurement opportunities open to small businesses and for profit companies, with breakdowns by location, funder, amount and closing date.',
  path: '/grants/businesses/',
});

export default function BusinessGrantsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
