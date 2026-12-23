import { Link } from "@tanstack/react-router";
import { Github, Linkedin, Mail, Coffee, Globe } from "lucide-react";
import { useLocked } from "@/lib/access";

const social = [
  {
    href: "https://github.com/derekyuan1000",
    icon: <Github className="size-4" />,
    label: "GitHub",
  },
  {
    href: "https://www.linkedin.com/in/derek-yuan-6900a6406/",
    icon: <Linkedin className="size-4" />,
    label: "LinkedIn",
  },
  { href: "mailto:contact@derekyuan.co.uk", icon: <Mail className="size-4" />, label: "Email" },
  { href: "https://ko-fi.com/derekyuan", icon: <Coffee className="size-4" />, label: "Ko-fi" },
  {
    href: "https://www.derekyuan.co.uk",
    icon: <Globe className="size-4" />,
    label: "derekyuan.co.uk",
  },
];

const navColumns: {
  heading: string;
  links: { label: string; to?: string; href?: string }[];
}[] = [
  {
    heading: "Portfolio",
    links: [
      { label: "Summary", to: "/dashboard" },
      { label: "Holdings", to: "/holdings" },
      { label: "Transactions", to: "/transactions" },
      { label: "Cash", to: "/cash" },
    ],
  },
  {
    heading: "Research",
    links: [
      { label: "Fundamentals", to: "/fundamentals" },
      { label: "Community", to: "/community" },
    ],
  },
  {
    heading: "Account",
    links: [
      { label: "Settings", to: "/settings" },
      { label: "Sign in", to: "/login" },
    ],
  },
];

export function SiteFooter() {
  const { signedOut, isLocked } = useLocked();

  // Only link to pages this visitor can open.
  const columns = navColumns
    .map((col) => ({
      ...col,
      links: col.links.filter((l) => !isLocked(l.to ?? "") && (l.to !== "/login" || signedOut)),
    }))
    .filter((col) => col.links.length > 0);

  return (
    <footer className="border-t border-hairline bg-canvas text-text-body">
      <div className="mx-auto max-w-[1200px] px-6 pb-10 pt-14">
        {/* Upper: nav columns */}
        <div className="grid grid-cols-2 gap-x-8 gap-y-10 md:grid-cols-4">
          {columns.map((col) => (
            <div key={col.heading}>
              <p className="eyebrow">{col.heading}</p>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <Link
                      to={l.to}
                      className="text-[15px] text-text-muted transition-colors hover:text-text-strong"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <div>
            <p className="eyebrow">Connect</p>
            <ul className="mt-4 space-y-2.5">
              {social.map((l) => (
                <li key={l.href}>
                  <a
                    href={l.href}
                    target={l.href.startsWith("mailto") ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-[15px] text-text-muted transition-colors hover:text-text-strong"
                  >
                    <span className="text-text-muted">{l.icon}</span>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Legal / copyright */}
        <div className="mt-12 flex flex-col gap-2 border-t border-hairline pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-[13px] text-text-muted">
            &copy; 2026 Derek Yuan · All rights reserved
          </p>
          <div className="flex gap-4">
            <Link
              to="/privacy"
              className="font-mono text-[13px] text-text-muted transition-colors hover:text-text-strong"
            >
              Privacy Policy
            </Link>
            <Link
              to="/terms"
              className="font-mono text-[13px] text-text-muted transition-colors hover:text-text-strong"
            >
              Terms &amp; Conditions
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
