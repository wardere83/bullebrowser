import Link from 'next/link';

const SECTIONS = [
  {
    href: '/grants/businesses/',
    eyebrow: 'For businesses',
    title: 'Grants for businesses',
    body: 'Federal and state grants, contracts and procurement notices open to small businesses and for profit companies.',
  },
  {
    href: '/grants/nonprofits/',
    eyebrow: 'For nonprofits',
    title: 'Grants for nonprofits',
    body: 'Federal and state grants open to 501(c)(3) and other nonprofit organizations.',
  },
];

export default function GrantsPage() {
  return (
    <div className="bg-[#EFF7F8] text-[#191825]">
      <section className="bg-[#071422] px-4 py-16 text-white sm:px-8 lg:px-12">
        <div className="mx-auto max-w-7xl">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#E8D833]">Grants</p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-5xl">
            Find U.S. grants that fit your organization
          </h1>
          <p className="mt-5 max-w-3xl text-base leading-relaxed">
            Choose the section that fits you. Each one is a live dashboard of open opportunities,
            refreshed daily from official sources, with expired listings removed.
          </p>
        </div>
      </section>
      <section className="px-4 py-12 sm:px-8 lg:px-12">
        <div className="mx-auto grid max-w-7xl gap-6 md:grid-cols-2">
          {SECTIONS.map((s) => (
            <Link
              key={s.href}
              href={s.href}
              className="group flex min-h-[220px] flex-col rounded-2xl border border-[#DCE9EC] bg-white p-8 transition-colors hover:border-[#20BAD1] hover:shadow-md"
            >
              <span className="text-xs font-semibold uppercase tracking-widest text-[#4F5A68]">
                {s.eyebrow}
              </span>
              <span className="mt-3 text-2xl font-bold text-[#071422]">{s.title}</span>
              <span className="mt-3 text-base leading-relaxed text-[#191825]">{s.body}</span>
              <span className="mt-auto pt-6 text-sm font-semibold text-[#071422] underline decoration-[#20BAD1] decoration-2 underline-offset-4 group-hover:decoration-[#071422]">
                Open the dashboard
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
