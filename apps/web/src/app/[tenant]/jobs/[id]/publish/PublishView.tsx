"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { JobShellError, JobTabHeader, JobTabs, PublishChip, useJobSummary } from "@/components/JobShell";
import { markdownToPlain } from "@/components/Markdown";
import { NavIcon } from "@/components/NavIcons";
import Time from "@/components/Time";
import { copyText, useToast } from "@/components/Toast";
import { useCopy } from "@/lib/copy-client";

interface JobPost {
  id: string;
  channel: string;
  status: string;
  postedAt?: string | null;
  externalRef?: string | null;
}

interface JobDescription {
  id: string;
  version: number;
  bodyMd: string;
  approvedAt?: string | null;
}

interface Job {
  id: string;
  title: string;
  status: string;
  slug?: string | null;
  location?: string | null;
  salaryBand?: string | null;
  experienceRange?: string | null;
  mustHaves?: string[];
  posts?: JobPost[];
  descriptions?: JobDescription[];
  _count?: { descriptions?: number };
}

type Portal = "naukri" | "linkedin";

const PORTALS: Array<{ key: Portal; name: string; mark: string; description: string }> = [
  { key: "naukri", name: "Naukri", mark: "N", description: "A post formatted for Naukri, ready to paste from your own account" },
  {
    key: "linkedin",
    name: "LinkedIn",
    mark: "in",
    description: "A post formatted for LinkedIn, ready to paste from your company page",
  },
];

/** The line every portal post ends with, naming the product that will call. */
function disclosure(productName: string): string {
  return `The first round is a short telephonic interview with ${productName}, an AI recruiter.`;
}

/** The JD as plain text that survives a paste into a portal's text box. */
function postBody(md: string): string {
  return md
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => {
      const bullet = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+/.test(line);
      const text = markdownToPlain(line);
      return bullet && text ? `• ${text}` : text;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildPost(portal: Portal, job: Job, jd: JobDescription, url: string, productName: string): string {
  const facts = [
    job.location,
    job.experienceRange && `Experience: ${job.experienceRange}`,
    job.salaryBand && `Salary: ${job.salaryBand}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const body = postBody(jd.bodyMd);

  if (portal === "naukri") {
    return [job.title, ...(facts ? [facts] : []), "", body, "", `How to apply: ${url}`, disclosure(productName)].join("\n");
  }
  const tag = job.title.replace(/[^A-Za-z0-9]+/g, "");
  return [
    `We're hiring: ${job.title}${job.location ? ` (${job.location})` : ""}`,
    "",
    body,
    "",
    `Apply here: ${url}`,
    disclosure(productName),
    "",
    `#hiring #${tag}`,
  ].join("\n");
}

const HEADLINE: Record<string, string> = {
  draft: "Not published yet",
  live: "Live on your job page",
  live_edited: "Live, showing an older version",
  archived: "Archived",
};

/**
 * Where the role is public.
 *
 * The careers page is the source of truth, so it gets the status card; portals
 * are copy-and-paste, so they get a row each and a reminder when the JD moves
 * on without them.
 */
export default function PublishView({
  tenant,
  id,
  productName,
  whatsappShareText,
}: {
  tenant: string;
  id: string;
  /** brand.product_name, read on the server. */
  productName: string;
  /** brand.whatsapp_share_text: what sits between the title and the link. */
  whatsappShareText: string;
}) {
  const t = useCopy();
  const { summary, error: summaryError, refresh } = useJobSummary();
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/${tenant}/jobs/${id}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to load job");
      setJob(data.job ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load job");
    }
  }, [tenant, id]);

  useEffect(() => {
    load();
    setOrigin(window.location.origin);
  }, [load]);

  async function publish() {
    setBusy("publish");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/jobs/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to publish job");
      setMessage(
        summary?.publish.state === "draft"
          ? "Published. The role is open and on your job page."
          : "Republished. Your job page now shows the latest approved JD."
      );
      await Promise.all([load(), refresh()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to publish job");
    } finally {
      setBusy(null);
    }
  }

  /**
   * The newest version is not approved yet. Approving it is a recorded,
   * explicit step (who and when, as in JD Studio); republishing follows only
   * if it succeeds.
   */
  async function approveAndRepublish() {
    setBusy("publish");
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/${tenant}/jobs/${id}/approve-jd`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not approve the new version");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not approve the new version");
      setBusy(null);
      return;
    }
    await publish();
  }

  async function copyPost(portal: Portal, name: string) {
    if (!job || !approvedJd) return;
    setBusy(portal);
    setError(null);
    try {
      const ok = await copyText(buildPost(portal, job, approvedJd, publicUrl, productName));
      if (!ok) throw new Error("Your browser blocked the clipboard. Try again.");
      const res = await fetch(`/api/${tenant}/jobs/${id}/posts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: portal }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Copied, but the posted date could not be saved");
      toast.show(`${name} post copied. Paste it into ${name}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not copy the post");
    } finally {
      setBusy(null);
    }
  }

  if (summaryError) return <JobShellError />;

  const publishInfo = summary?.publish;
  const perms = summary?.permissions;
  const approvedJd = (job?.descriptions ?? []).find((d) => d.approvedAt) ?? null;
  const hasDescriptions = (job?._count?.descriptions ?? 0) > 0;
  const state = publishInfo?.state ?? "draft";
  const isPublic = state === "live" || state === "live_edited";
  const publicUrl = job?.slug && origin ? `${origin}/j/${job.slug}` : "";
  const latest = publishInfo?.latestVersion ?? null;
  const posts = (job?.posts ?? []).filter((p) => p.channel !== "careers_page");
  const whatsapp = publicUrl
    ? `https://wa.me/?text=${encodeURIComponent(`${job?.title ?? "We're hiring"} ${whatsappShareText} ${publicUrl}`)}`
    : "";

  // The three things that take a role from draft to shared, read from the
  // same state as the cards below; nothing here is stored separately.
  const postedOn = PORTALS.filter((p) => posts.some((x) => x.channel === p.key && x.status === "posted")).map((p) => p.name);
  const steps = [
    {
      title: "Approve a description",
      detail: approvedJd
        ? `Version ${approvedJd.version} is approved`
        : hasDescriptions
          ? "Waiting for approval in JD Studio"
          : "Write or generate one in JD Studio",
      done: Boolean(approvedJd),
    },
    {
      title: "Publish your job page",
      detail: isPublic ? "Candidates can find and apply" : "One click once a version is approved",
      done: isPublic,
    },
    {
      title: "Share it",
      detail: postedOn.length > 0 ? `Posted on ${postedOn.join(" and ")}` : "WhatsApp, Naukri, LinkedIn",
      done: postedOn.length > 0,
    },
  ];
  const nowIdx = steps.findIndex((s) => !s.done);
  const initial = (job?.title ?? "").trim().charAt(0).toUpperCase() || "?";
  // Mirror the public page (j/[jobSlug]/page.tsx): the pay band shows only
  // when the approved body carries it verbatim, and a missing location is
  // omitted, not labelled.
  const band = job?.salaryBand?.trim() ?? "";
  const previewBand = band && approvedJd?.bodyMd.includes(band) ? band : "";
  const previewLocation = job?.location?.trim() ?? "";
  const previewExperience = job?.experienceRange?.trim() ?? "";

  const previewLink =
    isPublic && publicUrl ? (
      <a href={publicUrl} target="_blank" rel="noopener noreferrer" className="pb-btn pb-btn-line pb-btn-sm">
        Open job page
        <NavIcon name="external" size={13} />
        <span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    ) : undefined;

  return (
    <div className="jm pb">
      <JobTabHeader title={t("copy.portal.job.tab_publish")} intro={t("copy.portal.job.publish.intro")} actions={previewLink} />
      <JobTabs active="publish" />

      {error && <div className="notice notice-error">{error}</div>}
      {message && (
        <div className="notice notice-success" role="status">
          {message}
        </div>
      )}

      {!job || !summary ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {/* J50 — one status card */}
          <section className="pb-hero" aria-labelledby="page-title">
            <div className="pb-hero-main">
              <div className="pb-state">
                <PublishChip state={state} />
                {state === "live" && publishInfo?.publishedAt && (
                  <span className="pb-since">
                    Published <Time value={publishInfo.publishedAt} format="date" /> · up to date
                  </span>
                )}
              </div>
              <h2 id="page-title" className="pb-headline">
                {HEADLINE[state] ?? HEADLINE.draft}
              </h2>

              {/* Publishing needs an approved description. Saying so up front
                  beats a button that can only fail. */}
              {!approvedJd && (
                <div className="pb-alert">
                  <NavIcon name="alert" size={16} />
                  <div className="pb-alert-body">
                    <span>
                      <b>Before you can publish.</b>{" "}
                      {hasDescriptions
                        ? "This job has a description, but nobody has approved it yet. Approval is what makes a version publishable."
                        : "This job has no description yet. Write or generate one, then approve it."}
                    </span>
                    <span className="pb-alert-actions">
                      <Link href={`/${tenant}/jobs/${id}/jd`} className="pb-btn pb-btn-amber pb-btn-sm">
                        {hasDescriptions ? "Review and approve the JD" : "Open JD Studio"}
                      </Link>
                    </span>
                  </div>
                </div>
              )}

              {state === "draft" && perms?.canPublish && (
                <div className="pb-actions">
                  <button
                    type="button"
                    className="pb-btn pb-btn-amber"
                    onClick={publish}
                    disabled={busy !== null || !approvedJd}
                    title={approvedJd ? undefined : "Approve a job description first"}
                  >
                    <NavIcon name="globe" size={15} />
                    {busy === "publish" ? "Publishing…" : "Publish to your job page"}
                  </button>
                </div>
              )}

              {/* J51 — the JD moved on after publishing */}
              {state === "live_edited" && (
                <div className="pb-alert">
                  <NavIcon name="alert" size={16} />
                  <div className="pb-alert-body">
                    <span>
                      The JD changed on <Time value={publishInfo?.jdChangedAt ?? null} format="date" />. The public page
                      shows the older version.
                    </span>
                    {perms?.canPublish &&
                      (latest && !latest.approved ? (
                        perms.canApproveJd ? (
                          <span className="pb-alert-actions">
                            <Link href={`/${tenant}/jobs/${id}/jd`} className="pb-btn pb-btn-line pb-btn-sm">
                              Review changes
                            </Link>
                            <button
                              type="button"
                              className="pb-btn pb-btn-amber pb-btn-sm"
                              onClick={approveAndRepublish}
                              disabled={busy !== null}
                            >
                              {busy === "publish" ? "Republishing…" : `Approve version ${latest.version} and republish`}
                            </button>
                          </span>
                        ) : (
                          <span className="pb-sub">Version {latest.version} needs approval before it can go live.</span>
                        )
                      ) : (
                        <span className="pb-alert-actions">
                          <button type="button" className="pb-btn pb-btn-amber pb-btn-sm" onClick={publish} disabled={busy !== null}>
                            <NavIcon name="rotate" size={14} />
                            {busy === "publish" ? "Republishing…" : "Republish"}
                          </button>
                        </span>
                      ))}
                  </div>
                </div>
              )}

              {isPublic && publicUrl && (
                <>
                  <div className="pb-link">
                    <span className="pb-link-ico" aria-hidden>
                      <NavIcon name="link" size={15} />
                    </span>
                    <span className="pb-link-url" title={publicUrl}>
                      {publicUrl}
                    </span>
                    <div className="pb-link-actions">
                      <button
                        type="button"
                        className="pb-btn pb-btn-line pb-btn-sm"
                        onClick={async () =>
                          toast.show((await copyText(publicUrl)) ? "Link copied" : "Could not copy the link")
                        }
                      >
                        <NavIcon name="copy" size={14} />
                        Copy link
                      </button>
                      <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="pb-btn pb-btn-wa pb-btn-sm">
                        <NavIcon name="message" size={14} />
                        Share on WhatsApp<span className="visually-hidden"> (opens in a new tab)</span>
                      </a>
                    </div>
                  </div>
                  {/* J52 — the public page carries this disclosure above its call to apply. */}
                  <p className="pb-note">
                    <NavIcon name="shield" size={14} />
                    The page tells candidates that the first round is a short telephonic interview with Pratibha, an AI
                    recruiter, so nothing comes as a surprise.
                  </p>
                </>
              )}
            </div>

            <aside className="pb-hero-side" aria-label="How candidates see this role">
              <span className="pb-eyebrow">Your public job page</span>
              <div className="pb-mini" aria-hidden>
                <span className="pb-mini-strip" />
                <div className="pb-mini-top">
                  <span className="pb-mini-ava">{initial}</span>
                  <div className="pb-mini-text">
                    <b>{job.title}</b>
                  </div>
                </div>
                {(previewLocation || previewExperience || previewBand) && (
                  <div className="pb-mini-chips">
                    {previewLocation && (
                      <span>
                        <NavIcon name="mapPin" size={11} />
                        {previewLocation}
                      </span>
                    )}
                    {previewExperience && (
                      <span>
                        <NavIcon name="calendar" size={11} />
                        {previewExperience}
                      </span>
                    )}
                    {previewBand && (
                      <span>
                        <NavIcon name="wallet" size={11} />
                        {previewBand}
                      </span>
                    )}
                  </div>
                )}
                <span className="pb-mini-cta">
                  Next steps
                  <NavIcon name="arrowDown" size={12} />
                </span>
              </div>
              <p className="pb-side-note">
                {isPublic ? "This is what candidates see when they open your link." : "This is what candidates will see once you publish."}
              </p>
            </aside>
          </section>

          <section className="pb-card pb-steps-card" aria-label="How a role goes public">
            <ol className="pb-steps" role="list">
              {steps.map((s, i) => {
                const now = i === nowIdx;
                return (
                  <li
                    key={s.title}
                    className={`pb-step${s.done ? " done" : now ? " now" : ""}`}
                    aria-current={now ? "step" : undefined}
                  >
                    <span className="pb-step-n" aria-hidden>
                      {s.done ? <NavIcon name="check" size={13} /> : i + 1}
                    </span>
                    <div className="pb-step-text">
                      <b>
                        {s.done && <span className="visually-hidden">Done: </span>}
                        {s.title}
                      </b>
                      <span>{s.detail}</span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* J53 — job portals */}
          <section className="pb-card" aria-labelledby="portals-title">
            <div className="pb-card-head">
              <h2 id="portals-title">Job portals</h2>
            </div>
            {!summary.config.portalPosts ? (
              <p className="pb-upsell">
                <NavIcon name="lock" size={15} />
                <span>
                  Job portal posts are not included in your plan. <Link href={`/${tenant}/settings/subscription`}>See plans</Link>
                </span>
              </p>
            ) : (
              <>
                <ul className="pb-portals" role="list">
                  {PORTALS.map((p) => {
                    const post = posts.find((x) => x.channel === p.key && x.status === "posted");
                    const stale =
                      post?.postedAt && latest ? new Date(latest.createdAt) > new Date(post.postedAt) : false;
                    const disabledReason = !approvedJd
                      ? "Approve a job description first"
                      : !isPublic
                        ? "Publish your job page first, so the post can link to it"
                        : !perms?.canPublish
                          ? "Only admins can post this role"
                          : undefined;
                    return (
                      <li key={p.key} className="pb-portal">
                        <div className="pb-portal-top">
                          <span className={`pb-portal-mark ${p.key}`} aria-hidden>{p.mark}</span>
                          <div className="pb-portal-text">
                            <div className="pb-portal-name">{p.name}</div>
                            <div className="pb-portal-desc">{p.description}</div>
                          </div>
                        </div>
                        <div className="pb-portal-foot">
                          {post?.postedAt ? (
                            <span className={`pb-chip ${stale ? "amber" : "green"}`}>
                              Posted <Time value={post.postedAt} format="daymonth" />
                              {stale && " · JD changed since"}
                            </span>
                          ) : (
                            <span className="pb-chip">Not posted yet</span>
                          )}
                          <button
                            type="button"
                            className="pb-btn pb-btn-line pb-btn-sm"
                            onClick={() => copyPost(p.key, p.name)}
                            disabled={busy !== null || Boolean(disabledReason)}
                            title={disabledReason}
                            aria-label={`Copy the ${p.name} post`}
                          >
                            <NavIcon name="copy" size={14} />
                            {busy === p.key ? "Copying…" : stale ? "Copy updated post" : "Copy post"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="pb-note">
                  <NavIcon name="rotate" size={14} />
                  Portals never update themselves. If you edit the JD, copy and paste the post again, and Pratibha will
                  remind you here.
                </p>
              </>
            )}
          </section>
        </>
      )}
      {toast.node}
    </div>
  );
}
