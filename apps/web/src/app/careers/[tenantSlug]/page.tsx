import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { adminPrisma } from "@pratibha/prisma";
import { NavIcon } from "@/components/NavIcons";
import ThemeToggle from "@/components/ThemeToggle";
import { copyText } from "@/lib/copy";
import "@/app/jobs-module.css";

interface PageProps {
  params: { tenantSlug: string };
}

/** The statuses in which a workspace takes no applications. */
const PAUSED = ["suspended", "deleted_pending", "deleted", "pending_payment"];

/**
 * A workspace's hosted careers page: its logo (or its name, as text, when it
 * has none), its description, and every open role it has published, each
 * linking to that role's own page.
 *
 * Public, so no session and no tenant context: like the job page, this read
 * uses the unfiltered client and is narrowed to exactly what a careers page
 * shows. Open, published, not archived; never drafts or candidate data.
 * Wrapped in React's cache() so the metadata and the page share one query.
 */
const loadTenant = cache((tenantSlug: string) =>
  adminPrisma.tenant.findUnique({
    where: { slug: tenantSlug },
    select: {
      name: true,
      slug: true,
      status: true,
      companyProfile: { select: { description: true, logoAssetId: true } },
      jobs: {
        where: {
          status: "open",
          deletedAt: null,
          posts: { some: { channel: "careers_page", status: "posted" } },
        },
        orderBy: { createdAt: "desc" },
        select: { slug: true, title: true, location: true, experienceRange: true },
      },
    },
  })
);

const roleCount = (n: number) => `${n} ${n === 1 ? "open role" : "open roles"}`;

/** Browser tab and link previews name the company, not the product. */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const tenant = await loadTenant(params.tenantSlug);
  if (!tenant || tenant.status === "deleted") return { title: copyText("copy.public.careers.not_found") };
  const title = `${tenant.name} · ${copyText("copy.public.careers.subtitle")}`;
  const open = PAUSED.includes(tenant.status) ? 0 : tenant.jobs.length;
  const description = tenant.companyProfile?.description || roleCount(open);
  return { title, description, openGraph: { title, description, type: "website" } };
}

const POWERED_BY = (
  <footer className="pj-foot">
    Hiring powered by <b>Pratibha</b>
  </footer>
);

export default async function CareersPage({ params }: PageProps) {
  const tenant = await loadTenant(params.tenantSlug);

  if (!tenant || tenant.status === "deleted") {
    return (
      <div className="pj">
        <main className="pj-page">
          <section className="pj-empty">
            <span className="pj-empty-ico" aria-hidden>
              <NavIcon name="building" size={22} />
            </span>
            <h1>{copyText("copy.public.careers.not_found")}</h1>
          </section>
        </main>
        {POWERED_BY}
      </div>
    );
  }

  const paused = PAUSED.includes(tenant.status);
  const jobs = paused ? [] : tenant.jobs;
  const logoUrl = tenant.companyProfile?.logoAssetId ? `/api/public/${tenant.slug}/logo` : null;
  const initial = tenant.name.trim().charAt(0).toUpperCase() || "?";

  return (
    <div className="pj">
      <header className="pj-top">
        {/* The hero right below carries the name and the Careers label, so the
            bar shows the mark alone. */}
        <span className="pj-brand">
          {logoUrl ? (
            // The public logo route exposes only the pinned logo.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={tenant.name} className="pj-logo" />
          ) : (
            <span className="pj-logo-fallback" aria-hidden>{initial}</span>
          )}
        </span>
        <ThemeToggle />
      </header>

      <main className="pj-page">
        <section className="pj-hero" aria-labelledby="pj-title">
          <span className="pj-eyebrow">{copyText("copy.public.careers.subtitle")}</span>
          <h1 id="pj-title" className="pj-title">{tenant.name}</h1>
          {tenant.companyProfile?.description && <p className="pj-hero-sub">{tenant.companyProfile.description}</p>}
          <ul className="pj-facts" aria-label="Summary" role="list">
            <li>
              <NavIcon name="jobs" size={14} />
              {roleCount(jobs.length)}
            </li>
          </ul>
        </section>

        <section aria-labelledby="pj-roles-h" className="pj-roles-sec">
          <h2 id="pj-roles-h" className="pj-sec-title">{copyText("copy.public.careers.open_roles")}</h2>
          {jobs.length === 0 ? (
            <p className="pj-card pj-muted">
              {paused ? copyText("copy.public.careers.paused") : copyText("copy.public.careers.no_roles", { company: tenant.name })}
            </p>
          ) : (
            <ul className="pj-roles" role="list">
              {jobs.map((j) => (
                <li key={j.slug}>
                  <Link href={`/j/${j.slug}`} className="pj-role">
                    <span className="pj-role-ava" aria-hidden>{j.title.trim().charAt(0).toUpperCase() || "?"}</span>
                    <span className="pj-role-text">
                      <b>{j.title}</b>
                      {(j.location || j.experienceRange) && (
                        <span>{[j.location, j.experienceRange].filter(Boolean).join(" · ")}</span>
                      )}
                    </span>
                    <span className="pj-role-arrow" aria-hidden>
                      <NavIcon name="external" size={16} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      {POWERED_BY}
    </div>
  );
}
