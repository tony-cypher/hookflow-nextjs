'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** A menu link that shows when you are on its page, or on a page below it. */
export function NavLink({
  href,
  exact = false,
  children,
}: {
  href: string;
  exact?: boolean;
  children: string;
}) {
  const path = usePathname();
  const isCurrent = path === href || (!exact && path.startsWith(`${href}/`));
  return (
    <Link
      href={href}
      aria-current={isCurrent ? 'page' : undefined}
      className="hover:underline aria-[current]:font-medium aria-[current]:underline"
    >
      {children}
    </Link>
  );
}
