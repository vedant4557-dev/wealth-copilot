import type { ReactNode } from "react";
import Link               from "next/link";
import { cn }             from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/dashboard",    label: "Home",       icon: "⌂" },
  { href: "/portfolio",    label: "Portfolio",  icon: "◈" },
  { href: "/goals",        label: "Goals",      icon: "◎" },
  { href: "/ai",           label: "Copilot",    icon: "✦" },
  { href: "/research",     label: "Research",   icon: "⊞" },
  { href: "/intelligence", label: "Feed",       icon: "◉" },
];

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* Sidebar */}
      <aside className="flex w-56 flex-col border-r border-border bg-background-card">
        {/* Logo */}
        <div className="flex h-14 items-center px-4 border-b border-border">
          <span className="font-serif text-base font-medium tracking-tight">
            Wealth<span className="text-gold-foreground">Copilot</span>
          </span>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.href} {...item} />
          ))}
        </nav>

        {/* Bottom: user / settings */}
        <div className="border-t border-border p-3">
          <Link
            href="/settings"
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[12px] text-muted-foreground hover:bg-background-subtle hover:text-foreground"
          >
            <span>⚙</span>
            Settings
          </Link>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-6 py-6">
          {children}
        </div>
      </main>
    </div>
  );
}

function NavLink({ href, label, icon }: { href: string; label: string; icon: string }) {
  // In Next.js 15 we'd use usePathname — simplified here for clarity
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] transition-colors",
        "text-muted-foreground hover:bg-background-subtle hover:text-foreground",
        // Active state handled by NavLink client wrapper in real app
      )}
    >
      <span className="w-4 text-center text-base leading-none">{icon}</span>
      {label}
    </Link>
  );
}
