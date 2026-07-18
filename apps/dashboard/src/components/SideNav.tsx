"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOutButton } from "@/components/SignOutButton";

const PRIMARY = [
  { href: "/talk", label: "Talk" },
  { href: "/", label: "Today" },
  { href: "/tasks", label: "Tasks" },
  { href: "/timeline", label: "Timeline" },
  { href: "/ideas", label: "Ideas" },
  { href: "/feelings", label: "Feelings" },
  { href: "/weekly", label: "This week" },
];

const SECONDARY = [
  { href: "/sessions", label: "Sessions" },
  { href: "/review", label: "Review" },
  { href: "/settings", label: "Settings" },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

function NavLink({
  href,
  label,
  active,
  badge,
}: {
  href: string;
  label: string;
  active: boolean;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center justify-between rounded-lg px-3 py-1.5 text-sm transition-colors ${
        active
          ? "bg-neutral-100 font-medium text-neutral-900"
          : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
      }`}
    >
      <span>{label}</span>
      {badge != null && badge > 0 && (
        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
          {badge}
        </span>
      )}
    </Link>
  );
}

export function SideNav({ reviewCount }: { reviewCount: number }) {
  const pathname = usePathname();

  const links = (items: typeof PRIMARY) =>
    items.map((l) => (
      <NavLink
        key={l.href}
        href={l.href}
        label={l.label}
        active={isActive(pathname, l.href)}
        badge={l.href === "/review" ? reviewCount : undefined}
      />
    ));

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-52 shrink-0 flex-col border-r border-neutral-200 bg-white px-3 py-6 md:flex">
        <Link href="/" className="mb-6 px-3 text-sm font-semibold tracking-tight text-neutral-900">
          Voice Journal
        </Link>
        <nav className="flex flex-col gap-0.5">{links(PRIMARY)}</nav>
        <div className="my-4 border-t border-neutral-100" />
        <nav className="flex flex-col gap-0.5">{links(SECONDARY)}</nav>
        <div className="mt-auto px-3">
          <SignOutButton />
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="fixed inset-x-0 top-0 z-20 border-b border-neutral-200 bg-white/90 backdrop-blur md:hidden">
        <nav className="flex gap-1 overflow-x-auto px-2 py-2">
          {links([...PRIMARY, ...SECONDARY])}
        </nav>
      </div>
    </>
  );
}
