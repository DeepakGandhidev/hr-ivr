"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { parseSalaryBand } from "@pratibha/shared";
import { useCopy } from "@/lib/copy-client";
import { NavIcon } from "@/components/NavIcons";

const RING_R = 30;
const RING_C = 2 * Math.PI * RING_R;

/** "One per line" fields: trimmed, blank lines dropped. */
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export default function NewJobPage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const router = useRouter();
  const { tenant } = params;
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [salaryBand, setSalaryBand] = useState("");
  const [experienceRange, setExperienceRange] = useState("");
  const [mustHaves, setMustHaves] = useState("");
  const [goodToHaves, setGoodToHaves] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const musts = useMemo(() => lines(mustHaves), [mustHaves]);
  const goods = useMemo(() => lines(goodToHaves), [goodToHaves]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const payload = {
      title,
      location,
      salaryBand,
      experienceRange,
      mustHaves: lines(mustHaves),
      goodToHaves: lines(goodToHaves),
    };

    try {
      const res = await fetch(`/api/${tenant}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Failed to create job");
        return;
      }
      // The jobs list is server-rendered, so the Router Cache would serve the
      // payload from before this job existed. Without this the new job is
      // missing from the list until a hard reload.
      router.refresh();
      router.push(`/${tenant}/jobs/${data.job?.id ?? ""}`);
    } finally {
      setLoading(false);
    }
  }

  const band = salaryBand.trim() ? parseSalaryBand(salaryBand) : null;
  const bandOk = Boolean(band?.max);

  // The preview panel mirrors what the Jobs list card will show, from the
  // same five values the form collects; nothing here is stored separately.
  const checklist = [
    { label: "Title", done: title.trim().length > 0, required: true },
    { label: "Location", done: location.trim().length > 0 },
    { label: "Salary band", done: salaryBand.trim().length > 0 },
    { label: "Experience range", done: experienceRange.trim().length > 0 },
    { label: "Must-haves", done: musts.length > 0 },
  ];
  const filled = checklist.filter((c) => c.done).length;
  const initial = title.trim().charAt(0).toUpperCase() || "?";
  const readyTitle =
    filled === checklist.length ? "Ready to create" : title.trim() ? "Ready when you are" : "Add a title to start";

  return (
    <div className="nj">
      <div className="nj-head">
        <Link href={`/${tenant}/jobs`} className="nj-back">
          <NavIcon name="jobs" size={14} />
          All jobs
        </Link>
        <h1>{t("copy.portal.jobs.create_title")}</h1>
        <p className="nj-intro">{t("copy.portal.jobs.create_intro")}</p>
      </div>

      <div className="nj-body">
        <form onSubmit={handleSubmit} className="nj-form">
          {error && (
            <div className="nj-error" role="alert">
              <NavIcon name="alert" size={16} />
              {error}
            </div>
          )}

          <section className="nj-sec" aria-labelledby="nj-role-h">
            <header className="nj-sec-head">
              <span className="nj-sec-ico" aria-hidden>
                <NavIcon name="jobs" size={17} />
              </span>
              <div>
                <h2 id="nj-role-h">Role</h2>
                <p>What the job is called and where it is.</p>
              </div>
            </header>
            <div className="nj-fields">
              <div className="nj-field nj-span-2">
                <label htmlFor="title">
                  Title <span className="nj-req">Required</span>
                </label>
                <input
                  id="title"
                  type="text"
                  placeholder="MERN Stack Developer"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  className="nj-input nj-input-lg"
                />
              </div>
              <div className="nj-field nj-span-2">
                <label htmlFor="location">Location</label>
                <input
                  id="location"
                  type="text"
                  placeholder="Bengaluru / Remote"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="nj-input"
                />
              </div>
            </div>
          </section>

          <section className="nj-sec" aria-labelledby="nj-pay-h">
            <header className="nj-sec-head">
              <span className="nj-sec-ico" aria-hidden>
                <NavIcon name="wallet" size={17} />
              </span>
              <div>
                <h2 id="nj-pay-h">Pay and experience</h2>
                <p>Written the way you would in an advert. Pratibha reads the numbers out of it.</p>
              </div>
            </header>
            <div className="nj-fields">
              <div className="nj-field">
                <label htmlFor="salaryBand">Salary band</label>
                <input
                  id="salaryBand"
                  type="text"
                  placeholder="8–14 LPA"
                  value={salaryBand}
                  onChange={(e) => setSalaryBand(e.target.value)}
                  className="nj-input"
                  aria-describedby="salaryBand-read"
                />
                {salaryBand.trim() && (
                  <p id="salaryBand-read" className={`nj-read ${bandOk ? "ok" : "warn"}`}>
                    <NavIcon name={bandOk ? "check" : "alert"} size={13} />
                    {bandReading(salaryBand)}
                  </p>
                )}
              </div>
              <div className="nj-field">
                <label htmlFor="experienceRange">Experience range</label>
                <input
                  id="experienceRange"
                  type="text"
                  placeholder="3–6 years"
                  value={experienceRange}
                  onChange={(e) => setExperienceRange(e.target.value)}
                  className="nj-input"
                />
              </div>
            </div>
          </section>

          <section className="nj-sec" aria-labelledby="nj-matters-h">
            <header className="nj-sec-head">
              <span className="nj-sec-ico" aria-hidden>
                <NavIcon name="listChecks" size={17} />
              </span>
              <div>
                <h2 id="nj-matters-h">What matters</h2>
                <p>One requirement per line. Pratibha scores every CV against these.</p>
              </div>
            </header>
            <div className="nj-fields">
              <div className="nj-field">
                <label htmlFor="mustHaves">
                  Must-haves
                  {musts.length > 0 && <span className="nj-count">{musts.length}</span>}
                </label>
                <p className="nj-hint">One per line. These drive candidate scoring.</p>
                <textarea
                  id="mustHaves"
                  value={mustHaves}
                  onChange={(e) => setMustHaves(e.target.value)}
                  rows={6}
                  placeholder={"3+ years with React\nComfortable with REST APIs"}
                  className="nj-input nj-area"
                />
              </div>
              <div className="nj-field">
                <label htmlFor="goodToHaves">
                  Good-to-haves
                  {goods.length > 0 && <span className="nj-count">{goods.length}</span>}
                </label>
                <p className="nj-hint">One per line. Counted, but never disqualifying.</p>
                <textarea
                  id="goodToHaves"
                  value={goodToHaves}
                  onChange={(e) => setGoodToHaves(e.target.value)}
                  rows={6}
                  placeholder={"TypeScript\nAWS or GCP"}
                  className="nj-input nj-area"
                />
              </div>
            </div>
          </section>

          <footer className="nj-foot">
            <Link href={`/${tenant}/jobs`} className="nj-btn nj-btn-line">
              Cancel
            </Link>
            <button type="submit" disabled={loading} className="nj-btn nj-btn-amber">
              {loading && (
                <svg className="nj-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4Z" />
                </svg>
              )}
              {loading ? "Creating..." : "Create job"}
            </button>
          </footer>
        </form>

        <aside className="nj-side" aria-label="Preview">
          <span className="nj-eyebrow">Preview</span>
          <div className="nj-preview">
            <span className="nj-preview-strip" aria-hidden />
            <div className="nj-preview-top">
              <span className="nj-preview-ava" aria-hidden>{initial}</span>
              <div className="nj-preview-text">
                <b className={title.trim() ? undefined : "is-empty"}>{title.trim() || "Untitled role"}</b>
                <span>
                  <NavIcon name="mapPin" size={12} />
                  {location.trim() || "Location not set"}
                </span>
              </div>
              <span className="nj-preview-pill">Draft</span>
            </div>
            <div className="nj-preview-chips">
              {salaryBand.trim() && (
                <span className="nj-chip">
                  <NavIcon name="wallet" size={12} />
                  {salaryBand.trim()}
                </span>
              )}
              {experienceRange.trim() && (
                <span className="nj-chip">
                  <NavIcon name="calendar" size={12} />
                  {experienceRange.trim()}
                </span>
              )}
              {!salaryBand.trim() && !experienceRange.trim() && <span className="nj-chip is-empty">Pay and experience</span>}
            </div>
            <dl className="nj-preview-stats">
              <div>
                <dt>Must-haves</dt>
                <dd>{musts.length}</dd>
              </div>
              <div>
                <dt>Good-to-haves</dt>
                <dd>{goods.length}</dd>
              </div>
            </dl>
          </div>

          <div className="nj-ready">
            <div
              className="nj-ring"
              role="img"
              aria-label={`${filled} of ${checklist.length} details filled`}
              data-level={filled === checklist.length ? "done" : "mid"}
            >
              <svg viewBox="0 0 72 72" width="72" height="72" aria-hidden>
                <circle className="nj-ring-track" cx="36" cy="36" r={RING_R} />
                <circle
                  className="nj-ring-fill"
                  cx="36"
                  cy="36"
                  r={RING_R}
                  strokeDasharray={RING_C}
                  strokeDashoffset={RING_C * (1 - filled / checklist.length)}
                />
              </svg>
              <b>
                {filled}/{checklist.length}
              </b>
            </div>
            <div className="nj-ready-text">
              <b>{readyTitle}</b>
              <span>Only the title is required. The rest can be added on the role later.</span>
            </div>
          </div>
          <ul className="nj-checks">
            {checklist.map((c) => (
              <li key={c.label} className={c.done ? "done" : undefined}>
                <span className="nj-check-mark" aria-hidden>
                  {c.done && <NavIcon name="check" size={11} />}
                </span>
                {c.label}
                {c.required && !c.done && <em>required</em>}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}

/** I02: how the text band will be read into numbers for the salary policy. */
function bandReading(text: string) {
  const band = parseSalaryBand(text);
  const r = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  if (!band?.max) return "Not a band we can read as numbers. You can set the minimum and maximum on the role after saving.";
  return band.min
    ? `Read as ${r(band.min)} to ${r(band.max)} a year.`
    : `Read as up to ${r(band.max)} a year.`;
}
