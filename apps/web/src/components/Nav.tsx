'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/inspector', label: 'Inspector' },
  { href: '/scenarios', label: 'Scenarios' },
  { href: '/docs', label: 'Docs' },
];

export function Nav() {
  const path = usePathname();
  if (path?.startsWith('/interactive')) return null;
  return (
    <header className="border-b border-gray-200 bg-white">
      <nav
        aria-label="Main"
        className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
      >
        <Link href="/" className="font-semibold">
          AnchorSandbox
        </Link>
        {LINKS.slice(1).map((l) => (
          <Link
            key={l.href}
            href={l.href}
            aria-current={path === l.href ? 'page' : undefined}
            className={`text-sm ${path === l.href ? 'font-semibold text-indigo-700' : 'text-gray-600 hover:text-gray-900'}`}
          >
            {l.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
