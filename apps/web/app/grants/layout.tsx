import { product } from '@bullebrowser/brand-tokens';
import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata({
  title: 'Grants',
  description: `Live U.S. grant opportunities for businesses and nonprofits, from Grants.gov and the California Grants Portal, with breakdowns by location, funder and amount. Built by ${product.vendor}.`,
  path: '/grants/',
});

export default function GrantsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
