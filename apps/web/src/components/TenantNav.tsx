"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import ThemeToggle from "@/components/ThemeToggle";
import { NavIcon, type NavIconName } from "@/components/NavIcons";
import { useCopy } from "@/lib/copy-client";
import { applyTheme, isTheme, THEME_STORAGE_KEY, type Theme } from "@/lib/theme";

interface TenantNavProps {
  tenant: string;
  /**
   * Optional live counts shown as a saffron badge next to a nav link, keyed
   * by the link's built-in label (its id, which panel wording does not
   * change) — e.g. { Jobs: 6, Pipeline: 3 }. Pass real numbers
   * from wherever the page already fetches them; omit a key to hide its badge.
   */
  badges?: Record<string, number>;
}

/** Where the collapsed/expanded choice is remembered, per browser. */
const SIDEBAR_STORAGE_KEY = "pratibha-sidebar";

function readStoredCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "collapsed";
  } catch {
    return false;
  }
}

/**
 * The workspace sidebar: brand, the two link groups, the usage meter, help
 * and the theme switch. It collapses to an icon rail so a crowded pipeline
 * board gets the width back; the choice is kept in localStorage.
 *
 * Styling lives under `.sidebar` / `.sb-*` in globals.css, keyed off the
 * `data-collapsed` attribute set here. That keeps the two states (and the
 * narrow-screen top-bar layout) in one place instead of threading conditional
 * class strings through every element. Colors reference the --indigo /
 * --saffron brand tokens so the panel stays one constant color regardless of
 * the light/dark theme, as the reference design asks.
 *
 * The current page is marked with aria-current, which drives the active style
 * and tells a screen reader where it is.
 */
export function TenantNav({ tenant, badges }: TenantNavProps) {
  const t = useCopy();
  const pathname = usePathname() ?? "";

  // Server-rendered expanded, corrected in an effect: reading localStorage
  // during render would make the first client render disagree with the HTML.
  // `ready` suppresses the width transition on that first correction so a
  // collapsed sidebar does not visibly slide shut on every page load.
  const [collapsed, setCollapsed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setCollapsed(readStoredCollapsed());
    // Let the corrected width paint before transitions are switched on.
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const toggle = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "collapsed" : "expanded");
      } catch {
        // Still collapses for this page; it just will not be remembered.
      }
      return next;
    });
  }, []);

  const groups: { label: string; links: { href: string; id: string; label: string; icon: NavIconName; exact?: boolean }[] }[] = [
    {
      label: t("copy.portal.nav.group_hiring"),
      links: [
        { href: `/${tenant}`, id: "Overview", label: t("copy.portal.nav.overview"), icon: "overview", exact: true },
        { href: `/${tenant}/jobs`, id: "Jobs", label: t("copy.portal.nav.jobs"), icon: "jobs" },
        { href: `/${tenant}/pipeline`, id: "Pipeline", label: t("copy.portal.nav.pipeline"), icon: "pipeline" },
        { href: `/${tenant}/calls`, id: "Calls", label: t("copy.portal.nav.calls"), icon: "calls" },
      ],
    },
    {
      label: t("copy.portal.nav.group_settings"),
      links: [
        // Company first: it is the workspace's own identity, and the section
        // most people look for when they arrive here.
        { href: `/${tenant}/settings/company`, id: "Company profile", label: t("copy.portal.nav.company"), icon: "company" },
        // Replaces "Plan & usage": one section, with the meter leading it.
        { href: `/${tenant}/settings/subscription`, id: "Subscription", label: t("copy.portal.nav.subscription"), icon: "subscription" },
        { href: `/${tenant}/settings/profile`, id: "My profile", label: t("copy.portal.nav.profile"), icon: "profile" },
        { href: `/${tenant}/settings/email`, id: "Email", label: t("copy.portal.nav.email"), icon: "email" },
        { href: `/${tenant}/settings/team`, id: "Team", label: t("copy.portal.nav.team"), icon: "team" },
        { href: `/${tenant}/settings/templates`, id: "Templates", label: t("copy.portal.nav.templates"), icon: "templates" },
        { href: `/${tenant}/settings/call-windows`, id: "Call windows", label: t("copy.portal.nav.call_windows"), icon: "callWindows" },
        { href: `/${tenant}/settings/protocols`, id: "Interview", label: t("copy.portal.nav.interview"), icon: "interview" },
        { href: `/${tenant}/settings/ai-model`, id: "AI model", label: "AI model", icon: "zap" },
      ],
    },
  ];

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <nav className="sidebar" data-collapsed={collapsed ? "true" : "false"} data-ready={ready ? "true" : "false"} aria-label="Workspace">
      <div className="sb-head">
        <Link href={`/${tenant}`} className="sb-brand" title={collapsed ? "Pratibha" : undefined}>
          <span className="sb-mark">
            <BrandMarkIcon />
          </span>
          <span className="sb-brand-text">
            <span>Pratibha</span>
            <small>Hiring agent</small>
          </span>
        </Link>
        <button type="button" className="sb-collapse" onClick={toggle} aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed}>
          <NavIcon name={collapsed ? "expand" : "collapse"} size={16} />
        </button>
      </div>

      {groups.map((group) => (
        <div key={group.links[0].href} className="sb-group">
          <div className="sb-section" aria-hidden={collapsed}>
            {group.label}
          </div>
          {group.links.map((link) => {
            const active = isActive(link.href, link.exact);
            const count = badges?.[link.id];
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className="sb-link"
                title={collapsed ? link.label : undefined}
              >
                <span className="sb-ico">
                  <NavIcon name={link.icon} />
                </span>
                <span className="sb-label">{link.label}</span>
                {count ? (
                  <span className="sb-badge" aria-label={`${count} ${link.label}`}>
                    {count}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}

      <div className="sb-foot">
        <QuotaMeters tenant={tenant} collapsed={collapsed} />

        <button
          type="button"
          className="sb-help"
          title={collapsed ? t("copy.portal.nav.help_title") : undefined}
          aria-label={collapsed ? t("copy.portal.nav.help_title") : undefined}
        >
          <span className="sb-ico">
            <NavIcon name="help" />
          </span>
          <span className="sb-help-text">
            <b>{t("copy.portal.nav.help_title")}</b>
            <span>{t("copy.portal.nav.help_sub")}</span>
          </span>
        </button>

        <div className="sb-theme">{collapsed ? <CompactThemeToggle /> : <ThemeToggle />}</div>
      </div>
    </nav>
  );
}

function BrandMarkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M4 5.5C4 4.67 4.67 4 5.5 4h13c.83 0 1.5.67 1.5 1.5v9c0 .83-.67 1.5-1.5 1.5H9.7l-3.9 3.4c-.5.44-1.3.09-1.3-.58V16H5.5C4.67 16 4 15.33 4 14.5v-9Z"
        fill="currentColor"
      />
    </svg>
  );
}

const THEME_ORDER: Theme[] = ["light", "system", "dark"];
const THEME_ICON: Record<Theme, NavIconName> = { light: "sun", system: "monitor", dark: "moon" };
const THEME_NAME: Record<Theme, string> = { light: "Light", system: "Auto", dark: "Dark" };

/**
 * The collapsed rail has no room for the three-way Light/Auto/Dark toggle, so
 * one button cycles through the same three values, reading and writing the
 * same storage key as ThemeToggle so the two never disagree.
 */
function CompactThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (isTheme(stored)) setTheme(stored);
    } catch {
      // Private mode: keep the default.
    }
    setMounted(true);
  }, []);

  function cycle() {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
    setTheme(next);
    applyTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Applies for this page only.
    }
  }

  const label = mounted ? `Theme: ${THEME_NAME[theme]} (click to change)` : "Colour theme";
  return (
    <button type="button" className="sb-theme-compact" onClick={cycle} title={label} aria-label={label}>
      <NavIcon name={THEME_ICON[theme]} />
    </button>
  );
}

/**
 * Minutes used this month, against the plan's ceiling.
 *
 * Minutes lead because minutes are what is billed. The interview figure beside
 * them is an approximation and is labelled as one — customers think in
 * interviews, and dropping the unit they reason in makes the meter unreadable,
 * while presenting the estimate as exact invites the overage argument the meter
 * exists to prevent.
 *
 * Renders nothing until the numbers arrive, and nothing ever on an unlimited
 * plan: a progress bar that can never fill is noise in a sidebar someone looks
 * at all day. Collapsed, it shrinks to the bars alone with the figures in a
 * tooltip, so the rail still shows at a glance when minutes are running low.
 */
function QuotaMeters({ tenant, collapsed }: { tenant: string; collapsed: boolean }) {
  const [usage, setUsage] = useState<{
    meter: { interviewMinutesUsed: number; screeningsUsed: number };
    limits: { interviewMinutes: number | null; screenings: number | null };
    minutes: {
      used: number;
      limit: number | null;
      remaining: number | null;
      level: null | "warning" | "exhausted";
      approximateInterviewsRemaining: number | null;
    };
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/${tenant}/usage`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.meter) setUsage(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tenant]);

  if (!usage) return null;

  const { minutes } = usage;
  const showMinutes = minutes.limit !== null;
  const screeningLimit = usage.limits.screenings;

  if (!showMinutes && screeningLimit === null) return null;

  const minutesPct = showMinutes ? Math.min(100, (minutes.used / minutes.limit!) * 100) : 0;
  const screeningPct = screeningLimit !== null ? Math.min(100, (usage.meter.screeningsUsed / screeningLimit) * 100) : 0;
  const minutesTone = minutes.level === "exhausted" ? "danger" : minutes.level === "warning" ? "warning" : "ok";

  if (collapsed) {
    const summary = [
      showMinutes ? `Interview minutes: ${minutes.used} / ${minutes.limit}` : null,
      screeningLimit !== null ? `CV screenings: ${usage.meter.screeningsUsed} / ${screeningLimit}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    return (
      <div className="sb-meters sb-meters-compact" title={summary} aria-label={summary} role="img">
        {showMinutes && (
          <div className="sb-bar" data-tone={minutesTone}>
            <div style={{ width: `${minutesPct}%` }} />
          </div>
        )}
        {screeningLimit !== null && (
          <div className="sb-bar" data-tone="ok">
            <div style={{ width: `${screeningPct}%` }} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="sb-meters">
      {showMinutes && (
        <div className="sb-meter">
          <div className="sb-meter-row">
            <span>Interview minutes</span>
            <b>
              {minutes.used} / {minutes.limit}
            </b>
          </div>
          <div className="sb-bar" data-tone={minutesTone}>
            <div style={{ width: `${minutesPct}%` }} />
          </div>

          {/* Customers reason in interviews and are billed in minutes. Always
              "roughly": it is an estimate, and saying so is what stops it being
              quoted back at us. */}
          <div className="sb-meter-hint">
            {minutes.remaining} left
            {minutes.approximateInterviewsRemaining !== null &&
              ` · roughly ${minutes.approximateInterviewsRemaining} ${
                minutes.approximateInterviewsRemaining === 1 ? "interview" : "interviews"
              }`}
          </div>

          {minutes.level === "exhausted" ? (
            <div className="sb-meter-note" data-tone="danger">
              Out of minutes. Further interviews bill as overage.
            </div>
          ) : minutes.level === "warning" ? (
            <div className="sb-meter-note" data-tone="warning">
              {Math.round(minutesPct)}% of your minutes used.
            </div>
          ) : null}
        </div>
      )}

      {screeningLimit !== null && (
        <div className="sb-meter">
          <div className="sb-meter-row">
            <span>CV screenings</span>
            <b>
              {usage.meter.screeningsUsed} / {screeningLimit}
            </b>
          </div>
          <div className="sb-bar" data-tone="ok">
            <div style={{ width: `${screeningPct}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
