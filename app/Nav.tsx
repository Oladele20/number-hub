'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function Nav({ admin }: { admin: boolean }) {
  const path = usePathname();
  const items: [string, string][] = [['/dashboard', 'Wallet'], ['/boost', 'Boost'], ['/numbers', 'Numbers']];
  if (admin) items.push(['/admin', 'Admin']);
  return (
    <nav className="tabbar" aria-label="Main">
      <div className="tabbar-inner">
        {items.map(([href, label]) => (
          <Link key={href} href={href} className={path.startsWith(href) ? 'tab on' : 'tab'}>
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
