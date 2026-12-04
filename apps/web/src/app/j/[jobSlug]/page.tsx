import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { adminPrisma } from "@pratibha/prisma";
import Markdown from "@/components/Markdown";
import { NavIcon } from "@/components/NavIcons";
import ThemeToggle from "@/components/ThemeToggle";
import { copyText } from "@/lib/copy";
import "@/app/jobs-module.css";

interface PageProps {
  params: { jobSlug: string };
}

// The hosted careers page (§5 Stage 3) is public: there is no session and so
// no tenant context, which means RLS would hide the row. This read uses the
// unfiltered client on purpose, and is narrowed to exactly what a job post is
// meant to expose — an OPEN job and its APPROVED description. It must never
// be widened to unapproved drafts, closed roles, or candidate data.
//
// Wrapped in React's cache() so the metadata and the page share one query per
// request.
const loadJob = cache((jobSlug: string) =>
  adminPrisma.job.findFirst({
    // deletedAt is belt-and-braces: archiving also closes the role, so the
    // status filter already hides it. Both, because this page is public and a
    // future change to either rule must not quietly republish an archived job.
    where: { slug: jobSlug, status: "open", deletedAt: null },
    include: {
      tenant: {
        select: {
          name: true,
          slug: true,
          // The company's own description and logo, for the header. Pulled
          // through the tenant because this page is reached by job slug.
          companyProfile: { select: { description: true, logoAssetId: true } },
        },
      },
      descriptions: {
        where: { approvedAt: { not: null } },
        orderBy: { version: "desc" },
        take: 1,
      },
      // The version that was published. Publishing pins it here, so an edit
      // approved afterwards waits for a republish instead of going public
      // unannounced.
      posts: {
        where: { channel: "careers_page", status: "posted" },
        orderBy: { postedAt: "desc" },
        take: 1,
        select: { externalRef: true },
      },
    },
  })
);

const nonEmpty = (v: string | null | undefined): v is string => !!v && v.trim().length > 0;

/** Browser tab and link previews (WhatsApp, LinkedIn) name the role, not the product. */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const job = await loadJob(params.jobSlug);
  if (!job) return { title: copyText("copy.public.job.not_found") };
  const title = `${job.title} at ${job.tenant.name}`;
  // The same facts the hero shows; a role with none falls back to the
  // interview line so the preview never inherits the generic brand tagline.
  const facts = [job.location, job.experienceRange].filter(nonEmpty).join(" · ");
  const description =
    facts ||
    job.tenant.companyProfile?.description ||
    copyText("copy.public.job.interview_line", { company: job.tenant.name, job: job.title });
  return { title, description, openGraph: { title, description, type: "website" } };
}

const POWERED_BY = (
  <footer className="pj-foot">
    Hiring powered by <b>Pratibha</b>
  </footer>
);

export default async function CareersJobPage({ params }: PageProps) {
  const job = await loadJob(params.jobSlug);

  if (!job) {
    return (
      <div className="pj">
        <main className="pj-page">
          <section className="pj-empty">
            <span className="pj-empty-ico" aria-hidden>
              <NavIcon name="jobs" size={22} />
            </span>
            <h1>{copyText("copy.public.job.not_found")}</h1>
          </section>
        </main>
        {POWERED_BY}
      </div>
    );
  }

  // Still approved-only: the pinned id is looked up under the same filter, so a
  // stray reference can never surface an unapproved draft. Posts published
  // before pinning existed carry no reference and keep the latest approved.
  const pinnedId = job.posts[0]?.externalRef ?? null;
  const pinned = pinnedId
    ? await adminPrisma.jobDescription.findFirst({
        where: { id: pinnedId, jobId: job.id, approvedAt: { not: null } },
      })
    : null;
  const jd = pinned ?? job.descriptions[0];

  // Every JD generator opens with "## {title}" (mockJd in generate-jd/route.ts,
  // scripts/seed-mock-data.js) and the live prompt does not forbid it. The hero
  // already carries the title, so an opening heading that is exactly the title
  // is dropped: first heading only, exact match only, case-insensitive. A
  // ```markdown fence around the whole body (which Markdown's normalize()
  // unwraps) is kept and looked through. Everything else is untouched.
  const escapedTitle = job.title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titleHeading = new RegExp(
    `^(\\s*(?:\`\`\`|~~~)[^\\n]*\\n)?\\s*#{1,6}[ \\t]*${escapedTitle}[ \\t]*#*[ \\t]*(?:\\n|$)`,
    "i"
  );
  const bodyMd = jd ? (escapedTitle ? jd.bodyMd.replace(/\r\n?/g, "\n").replace(titleHeading, "$1") : jd.bodyMd) : null;

  const company = job.tenant;
  const logoUrl = company.companyProfile?.logoAssetId ? `/api/public/${company.slug}/logo` : null;
  const companyInitial = company.name.trim().charAt(0).toUpperCase() || "?";
  const number = process.env.PRATIBHA_NUMBER;

  // The pay band is shown only when the approved description already carries
  // it verbatim: the page never publishes pay the recruiter edited out, and the
  // chip can never disagree with the pinned body (a mismatch just hides it).
  const band = job.salaryBand?.trim();
  const publishedBand = band && jd && jd.bodyMd.includes(band) ? band : null;
  const facts = [
    { key: "location", icon: "mapPin" as const, label: "Location", value: job.location?.trim() || null },
    { key: "experience", icon: "calendar" as const, label: "Experience", value: job.experienceRange?.trim() || null },
    { key: "salary", icon: "wallet" as const, label: "Salary band", value: publishedBand },
  ].filter((f): f is typeof f & { value: string } => Boolean(f.value));

  return (
    <div className="pj">
      <header className="pj-top">
        <Link href={`/careers/${company.slug}`} className="pj-brand">
          {logoUrl ? (
            // Served by the public logo route, not the authenticated asset one:
            // this page has no session. That route exposes only the pinned logo.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={company.name} className="pj-logo" />
          ) : (
            <span className="pj-logo-fallback" aria-hidden>{companyInitial}</span>
          )}
          <span className="pj-brand-text">
            <b>{company.name}</b>
            <span>{copyText("copy.public.careers.subtitle")}</span>
          </span>
        </Link>
        <ThemeToggle />
      </header>

      <main className="pj-page">
        <section className="pj-hero" aria-labelledby="pj-title">
          <span className="pj-eyebrow">Open role</span>
          <h1 id="pj-title" className="pj-title">{job.title}</h1>
          {facts.length > 0 && (
            <ul className="pj-facts" aria-label="Role details" role="list">
              {facts.map((f) => (
                <li key={f.key}>
                  <NavIcon name={f.icon} size={14} />
                  {f.value}
                </li>
              ))}
            </ul>
          )}
          <div className="pj-hero-actions">
            <a href="#next-steps" className="pj-btn pj-btn-amber">
              Next steps
              <NavIcon name="arrowDown" size={15} />
            </a>
            <Link href={`/careers/${company.slug}`} className="pj-btn pj-btn-ghost">
              All roles at {company.name}
            </Link>
          </div>
        </section>

        <div className="pj-body">
          <div className="pj-main">
            {company.companyProfile?.description && (
              <section className="pj-card pj-about" aria-labelledby="pj-about-h">
                <h2 id="pj-about-h">About {company.name}</h2>
                <p>{company.companyProfile.description}</p>
              </section>
            )}
            <section className="pj-card" aria-labelledby="pj-role-h">
              <h2 id="pj-role-h">Job description</h2>
              {jd ? (
                <Markdown source={bodyMd} className="md-public pj-md" />
              ) : (
                <p className="pj-muted">{copyText("copy.public.job.no_description")}</p>
              )}
            </section>
          </div>

          <aside className="pj-side">
            <section id="next-steps" className="pj-apply" aria-labelledby="pj-next-h">
              <h2 className="pj-eyebrow" id="pj-next-h">Next steps</h2>
              <p>{copyText("copy.public.job.interview_line", { company: company.name, job: job.title })}</p>
              {number && (
                <a href={`tel:${number}`} className="pj-call">
                  <NavIcon name="calls" size={18} />
                  {number}
                </a>
              )}
            </section>

            <section className="pj-card pj-glance" aria-labelledby="pj-glance-h">
              <h2 id="pj-glance-h">At a glance</h2>
              <dl>
                <div>
                  <dt>
                    <NavIcon name="building" size={14} />
                    Company
                  </dt>
                  <dd>{company.name}</dd>
                </div>
                {facts.map((f) => (
                  <div key={f.key}>
                    <dt>
                      <NavIcon name={f.icon} size={14} />
                      {f.label}
                    </dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </aside>
        </div>
      </main>

      {POWERED_BY}
    </div>
  );
}
