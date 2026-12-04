"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  DEFAULT_PLAN_CONSTANTS,
  estimatePlan,
  formatPlanMinutes,
  GUARDRAIL_ERROR,
  MAX_CUSTOM_QUESTIONS,
  touchesPersonalTopic,
  TRIM_WARNING,
  type PlanConstants,
} from "@pratibha/shared";
import Dialog from "@/components/Dialog";
import { NavIcon, type NavIconName } from "@/components/NavIcons";
import { useToast } from "@/components/Toast";
import { useCopy } from "@/lib/copy-client";

type Difficulty = "easy" | "moderate" | "hard" | "expert";
type Mismatch = "note" | "check" | "end";

interface Protocol {
  id?: string;
  jobId?: string | null;
  instructionText: string;
  durationMinutes: number;
  difficulty: Difficulty;
  minQuestions: number;
  maxQuestions: number;
  focusAreas?: string[] | null;
  agentName?: string | null;
  companyName?: string | null;
  screenNotice: boolean;
  screenSalary: boolean;
  screenReasonLeaving: boolean;
  screenGaps: boolean;
  screenLocation: boolean;
  screenWorkMode: boolean;
  screenTravel: boolean;
  screenReference: boolean;
  shareBand: boolean;
  mismatchAction: Mismatch;
  introduceRole: boolean;
  candidateQuestions: boolean;
  hearBackDays: number | null;
  customQuestions: string[];
}

interface Job {
  id: string;
  title: string;
  status: string;
  salaryMin: number | null;
  salaryMax: number | null;
  overrides: boolean;
}

interface Loaded {
  protocols: Protocol[];
  jobs: Job[];
  constants: PlanConstants;
  tuningAllowed: boolean;
  canEdit: boolean;
  tenantName: string;
  defaults?: Partial<Protocol>;
  maxCustomQuestions?: number;
}

/** The migration's defaults, for a workspace that has never saved. */
const DEFAULTS: Protocol = {
  jobId: null,
  instructionText: "",
  durationMinutes: 10,
  difficulty: "moderate",
  minQuestions: 6,
  maxQuestions: 10,
  focusAreas: [],
  agentName: null,
  companyName: null,
  screenNotice: true,
  screenSalary: true,
  screenReasonLeaving: true,
  screenGaps: true,
  screenLocation: false,
  screenWorkMode: false,
  screenTravel: false,
  screenReference: false,
  shareBand: true,
  mismatchAction: "check",
  introduceRole: true,
  candidateQuestions: true,
  hearBackDays: 3,
  customQuestions: [],
};

const DIFFICULTY: { value: Difficulty; label: string; hint: string; level: number }[] = [
  { value: "easy", label: "Easy", hint: "What they have done. Accepts a good enough answer and moves on. Suits freshers.", level: 1 },
  { value: "moderate", label: "Moderate", hint: "Real work on their CV, one follow up for specifics.", level: 2 },
  { value: "hard", label: "Hard", hint: "Probes trade offs and failures, follows up twice on vague answers.", level: 3 },
  { value: "expert", label: "Expert", hint: "Senior hire depth. Challenges claims that do not hold together.", level: 4 },
];

const SCREENERS: { field: keyof Protocol; label: string; why: string; icon: NavIconName }[] = [
  { field: "screenNotice", label: "Notice period and joining date", why: "The number one reason offers fall through", icon: "calendar" },
  { field: "screenSalary", label: "Current and expected salary", why: "Handled by your salary policy below", icon: "wallet" },
  { field: "screenReasonLeaving", label: "Reason for leaving the last job", why: "Asked neutrally, answer goes in the report", icon: "logout" },
  { field: "screenGaps", label: "Gaps in the CV, if screening found any", why: "Only asked when a gap exists, so it costs nothing otherwise", icon: "templates" },
  { field: "screenLocation", label: "Location, commute or relocation", why: "Uses the job's location", icon: "mapPin" },
  { field: "screenWorkMode", label: "Work mode expectations", why: "Office, hybrid or field, as the role needs", icon: "building" },
  { field: "screenTravel", label: "Willingness to travel for field work", why: "For sales and service roles", icon: "globe" },
  { field: "screenReference", label: "A reference from the last job", why: "Previous manager or HR, name and number, for your later checks", icon: "team" },
];

const MISMATCH: { value: Mismatch; label: string; hint: string; icon: NavIconName }[] = [
  { value: "note", label: "Note it and carry on", hint: "The mismatch goes in the report. The interview continues as normal.", icon: "templates" },
  { value: "check", label: "State the band and ask", hint: "Pratibha shares the band, asks if they can work within it, and notes the answer.", icon: "message" },
  { value: "end", label: "Wrap up politely", hint: "The interview ends early and the candidate is marked as a mismatch.", icon: "xcircle" },
];

const SECTIONS: { id: string; label: string; sub: string; icon: NavIconName }[] = [
  { id: "basics", label: "Basics", sub: "Length, questions, difficulty", icon: "sliders" },
  { id: "screeners", label: "Screeners", sub: "Practical questions", icon: "listChecks" },
  { id: "salary", label: "Salary policy", sub: "Band and mismatches", icon: "wallet" },
  { id: "conversation", label: "Conversation", sub: "Intro, questions, follow up", icon: "message" },
  { id: "questions", label: "Your questions", sub: "Up to three, word for word", icon: "sparkles" },
  { id: "identity", label: "Identity and tone", sub: "Names and instructions", icon: "interview" },
];

const ALWAYS_TRUE =
  "Candidates are told the call is recorded and assessed, and can decline. One question at a time, wrapped up politely. No commitments: no offers, no joining dates, no pay promises. No personal life questions: religion, caste, marital status, family plans, health. These cannot be switched off, on any plan.";

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Timeline colours per plan line, so the bar reads the same as the legend. */
const LINE_TONE: Record<string, string> = { greeting: "free", intro: "intro", screeners: "screeners", questions: "questions", candidate: "candidate" };

/** Field-by-field equality, so the save bar only appears for real edits. */
function sameProtocol(a: Protocol, b: Protocol, focusA: string, focusB: string): boolean {
  const keys = Object.keys(DEFAULTS) as (keyof Protocol)[];
  for (const k of keys) {
    if (k === "focusAreas" || k === "jobId" || k === "id") continue;
    if (k === "customQuestions") {
      const qa = (a.customQuestions ?? []).map((q) => q.trim()).filter(Boolean).join("\n");
      const qb = (b.customQuestions ?? []).map((q) => q.trim()).filter(Boolean).join("\n");
      if (qa !== qb) return false;
      continue;
    }
    if ((a[k] ?? null) !== (b[k] ?? null)) return false;
  }
  return focusA.trim() === focusB.trim();
}

/**
 * Interview settings. What Pratibha covers on every call for a workspace, or
 * for one job that wants its own settings.
 *
 * The plan at the top is the point: every switch below costs interview time,
 * and the timeline shows the call filling up (or overflowing) as choices are
 * made. The sections are one long form with a sticky index that follows the
 * scroll, so the whole configuration is visible without tabs hiding half of
 * it; the save bar appears only when something has changed.
 */
export default function InterviewSettingsPage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const { tenant } = params;
  const toast = useToast();
  const uid = useId();
  const [data, setData] = useState<Loaded | null>(null);
  const [scope, setScope] = useState(""); // "" = workspace default
  const [draft, setDraft] = useState<Protocol>(DEFAULTS);
  const [base, setBase] = useState<Protocol>(DEFAULTS);
  const [focusText, setFocusText] = useState("");
  const [baseFocus, setBaseFocus] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<string | null>(null);
  const [showOverrides, setShowOverrides] = useState(false);
  const [active, setActive] = useState("basics");
  const mainRef = useRef<HTMLDivElement | null>(null);

  // Deep link from a job's "Interview setup" card: /settings/protocols?job=<id>
  useEffect(() => {
    const job = new URLSearchParams(window.location.search).get("job");
    if (job) setScope(job);
  }, []);

  const load = useCallback(async () => {
    const r = await fetch(`/api/${tenant}/interview-protocols`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setError(d.message || "Could not load interview settings");
      return;
    }
    setError(null);
    setData(d);
  }, [tenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const workspaceDefault = useMemo(() => data?.protocols.find((p) => !p.jobId), [data]);
  const maxCustom = data?.maxCustomQuestions ?? MAX_CUSTOM_QUESTIONS;
  const own = useMemo(() => data?.protocols.find((p) => (p.jobId ?? "") === scope), [data, scope]);
  const job = data?.jobs.find((j) => j.id === scope) ?? null;
  const overriding = data?.jobs.filter((j) => j.overrides) ?? [];

  // Switching scope loads that scope's settings, or the workspace default as
  // the starting point, so a new per job override does not begin empty.
  useEffect(() => {
    const defaults = { ...DEFAULTS, ...(data?.defaults ?? {}) };
    const start = own ?? workspaceDefault ?? defaults;
    const next: Protocol = { ...defaults, ...start, customQuestions: Array.isArray(start.customQuestions) ? start.customQuestions : [], jobId: scope || null };
    const focus = (start.focusAreas ?? []).join(", ");
    setDraft(next);
    setBase(next);
    setFocusText(focus);
    setBaseFocus(focus);
    setError(null);
    setErrorField(null);
  }, [scope, own, workspaceDefault, data?.defaults]);

  // The section index follows the scroll.
  useEffect(() => {
    if (!data) return;
    const nodes = SECTIONS.map((s) => document.getElementById(`${uid}-sec-${s.id}`)).filter(Boolean) as HTMLElement[];
    if (!nodes.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.getAttribute("data-section") ?? "basics");
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0 }
    );
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, [data, uid]);

  function set<K extends keyof Protocol>(key: K, value: Protocol[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }
  function jump(id: string) {
    document.getElementById(`${uid}-sec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setActive(id);
  }

  const questions = [0, 1, 2].map((i) => draft.customQuestions[i] ?? "");
  const setQuestion = (i: number, v: string) => {
    const next = [...questions];
    next[i] = v;
    set("customQuestions", next);
  };

  const plan = useMemo(
    () =>
      estimatePlan(
        {
          durationMinutes: Number(draft.durationMinutes) || 0,
          minQuestions: Number(draft.minQuestions) || 0,
          maxQuestions: Number(draft.maxQuestions) || 0,
          introduceRole: draft.introduceRole,
          candidateQuestions: draft.candidateQuestions,
          customQuestions: draft.customQuestions,
          screeners: {
            notice: draft.screenNotice,
            salary: draft.screenSalary,
            reasonLeaving: draft.screenReasonLeaving,
            gaps: draft.screenGaps,
            location: draft.screenLocation,
            workMode: draft.screenWorkMode,
            travel: draft.screenTravel,
            reference: draft.screenReference,
          },
        },
        data?.constants ?? DEFAULT_PLAN_CONSTANTS
      ),
    [draft, data]
  );

  // The same check the server makes, shown while typing.
  const guardrailOn = (text: string) => touchesPersonalTopic(text);
  const anyGuardrail = questions.some(guardrailOn) || guardrailOn(draft.instructionText);
  const dirty = !!data && !sameProtocol(draft, base, focusText, baseFocus);

  async function save() {
    setSaving(true);
    setError(null);
    setErrorField(null);
    try {
      const focusAreas = focusText.split(",").map((s) => s.trim()).filter(Boolean);
      const body = {
        ...(scope ? { jobId: scope } : {}),
        instructionText: draft.instructionText,
        durationMinutes: Number(draft.durationMinutes),
        difficulty: draft.difficulty,
        minQuestions: Number(draft.minQuestions),
        maxQuestions: Number(draft.maxQuestions),
        focusAreas,
        agentName: draft.agentName?.trim() || null,
        companyName: draft.companyName?.trim() || null,
        screenNotice: draft.screenNotice,
        screenSalary: draft.screenSalary,
        screenReasonLeaving: draft.screenReasonLeaving,
        screenGaps: draft.screenGaps,
        screenLocation: draft.screenLocation,
        screenWorkMode: draft.screenWorkMode,
        screenTravel: draft.screenTravel,
        screenReference: draft.screenReference,
        shareBand: draft.shareBand,
        mismatchAction: draft.mismatchAction,
        introduceRole: draft.introduceRole,
        candidateQuestions: draft.candidateQuestions,
        hearBackDays: draft.hearBackDays ? Number(draft.hearBackDays) : null,
        customQuestions: questions.map((q) => q.trim()).filter(Boolean),
      };
      const res = await fetch(`/api/${tenant}/interview-protocols`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.message || "Could not save");
        setErrorField(d.details?.field ?? null);
        return;
      }
      await load();
      toast.show(scope ? `Saved for ${job?.title ?? "this job"}.` : "Workspace default saved.");
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setDraft(base);
    setFocusText(baseFocus);
    setError(null);
    setErrorField(null);
  }

  async function revertToDefault(jobId: string) {
    const res = await fetch(`/api/${tenant}/interview-protocols?jobId=${encodeURIComponent(jobId)}`, { method: "DELETE" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.message || "Could not remove the override");
      return;
    }
    await load();
    toast.show("That job now uses the workspace default.");
  }

  // Cmd/Ctrl+S saves; leaving with edits gets the browser prompt.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && !anyGuardrail && !saving && data?.canEdit) void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, anyGuardrail, saving, draft, focusText, scope]);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);

  if (!data) {
    return (
      <div className="iv">
        {error ? (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        ) : (
          <div className="iv-skeleton" aria-busy="true">
            <div className="iv-skeleton-hero" />
            <div className="iv-skeleton-body">
              <div />
              <div />
            </div>
          </div>
        )}
      </div>
    );
  }

  const locked = !data.canEdit;
  const tuningLocked = locked || !data.tuningAllowed;
  const diff = DIFFICULTY.find((d) => d.value === draft.difficulty) ?? DIFFICULTY[1];
  const duration = Number(draft.durationMinutes) || 0;
  const screenersOn = SCREENERS.filter((s) => Boolean(draft[s.field])).length;
  const questionsFilled = questions.filter((q) => q.trim()).length;
  // The bar is the configured length; segments share it in proportion, and
  // anything past the length shows as overflow.
  const scale = Math.max(duration, plan.total, 1);
  const segments = plan.lines.filter((l) => l.minutes > 0);

  return (
    <div className="iv">
      <div className="page-head iv-head">
        <div>
          <h1>{t("copy.portal.settings.interview.title")}</h1>
          <p className="muted">{t("copy.portal.settings.interview.intro")}</p>
        </div>
        <div className="iv-scope">
          <label htmlFor={`${uid}-scope`}>
            <NavIcon name="jobs" size={13} /> Settings for
          </label>
          <select id={`${uid}-scope`} value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">All jobs (workspace default)</option>
            {data.jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
                {j.overrides ? " · own settings" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && !errorField && (
        <div className="notice notice-error iv-notice" role="alert">
          {error}
        </div>
      )}
      {locked && (
        <div className="iv-banner">
          <NavIcon name="lock" size={15} /> Only owners and admins can change interview settings. You can look, but not save.
        </div>
      )}
      {!data.tuningAllowed && !locked && (
        <div className="iv-banner">
          <NavIcon name="zap" size={15} />
          <span>
            Screeners, salary policy, your own questions, difficulty, focus areas and instructions are part of interview style tuning, which is not on your plan. Length and question counts are on every plan.{" "}
            <Link href={`/${tenant}/settings/subscription`}>See plans</Link>.
          </span>
        </div>
      )}

      {/* ---- plan hero ------------------------------------------------------ */}
      <section className={`iv-hero${plan.over ? " over" : ""}`} aria-live="polite" aria-label="The interview this builds">
        <div className="iv-hero-main">
          <div className="iv-hero-top">
            <div>
              <span className="iv-eyebrow">The interview this builds</span>
              <div className="iv-hero-total">
                <strong>{plan.label}</strong>
                <span>
                  min needed <em>of {duration}</em>
                </span>
              </div>
            </div>
            <span className={`iv-fit ${plan.over ? "bad" : "ok"}`}>
              <NavIcon name={plan.over ? "alert" : "check"} size={13} />
              {plan.over ? "Over length" : "Fits with room to wrap up"}
            </span>
          </div>

          <div className="iv-timeline" role="img" aria-label={`${plan.label} of ${duration} minutes used`}>
            {segments.map((l) => (
              <span key={l.key} className={`iv-seg ${LINE_TONE[l.key] ?? "questions"}`} style={{ width: `${(l.minutes / scale) * 100}%` }} title={`${l.label}: ${formatPlanMinutes(l.minutes)}`} />
            ))}
            {plan.total < duration && <span className="iv-seg spare" style={{ width: `${((duration - plan.total) / scale) * 100}%` }} title="Spare time goes to more core questions" />}
            {plan.total > duration && <span className="iv-limit" style={{ left: `${(duration / scale) * 100}%` }} />}
          </div>

          <ul className="iv-legend">
            {plan.lines.map((l) => (
              <li key={l.key}>
                <i className={`iv-swatch ${LINE_TONE[l.key] ?? "questions"}`} />
                <span>{l.label}</span>
                <b>{formatPlanMinutes(l.minutes)}</b>
              </li>
            ))}
            {plan.total < duration && (
              <li>
                <i className="iv-swatch spare" />
                <span>Spare, for more core questions</span>
                <b>{formatPlanMinutes(Math.round((duration - plan.total) * 2) / 2)}</b>
              </li>
            )}
          </ul>

          {plan.over ? (
            <p className="iv-hero-note bad" role="status">
              <NavIcon name="alert" size={14} /> {TRIM_WARNING(plan.label, duration)}
            </p>
          ) : (
            <p className="iv-hero-note">
              <NavIcon name="check" size={14} /> The clock starts at the first question. Greeting and consent are free, and an interview that overruns is wrapped up politely, never cut off.
            </p>
          )}
        </div>

        <aside className="iv-hero-side">
          <span className="iv-eyebrow">Applies to</span>
          <div className="iv-hero-scope">
            <h2>{job ? job.title : "All jobs"}</h2>
            <p>
              {scope
                ? own
                  ? "This job has its own settings."
                  : "Uses the workspace default. Saving gives this job its own settings."
                : overriding.length > 0
                  ? `Every job without its own settings. ${overriding.length} ${overriding.length === 1 ? "job overrides" : "jobs override"} it.`
                  : "Every job. No job overrides it."}
            </p>
          </div>
          <dl className="iv-hero-stats">
            <div>
              <dt>Length</dt>
              <dd>{duration} min</dd>
            </div>
            <div>
              <dt>Questions</dt>
              <dd>
                {draft.minQuestions}–{draft.maxQuestions}
              </dd>
            </div>
            <div>
              <dt>Difficulty</dt>
              <dd>{diff.label}</dd>
            </div>
            <div>
              <dt>Screeners</dt>
              <dd>{screenersOn} on</dd>
            </div>
          </dl>
          <div className="iv-hero-actions">
            {scope && own && !locked && (
              <button type="button" className="iv-btn-ghost" onClick={() => revertToDefault(scope)}>
                <NavIcon name="rotate" size={13} /> Use workspace default
              </button>
            )}
            {!scope && overriding.length > 0 && (
              <button type="button" className="iv-btn-ghost" onClick={() => setShowOverrides(true)}>
                <NavIcon name="jobs" size={13} /> See overriding jobs
              </button>
            )}
          </div>
        </aside>
      </section>
      <p className="iv-hero-fine">
        <NavIcon name="callWindows" size={14} /> Changes apply to interviews that start after you save. Candidates already mid call finish on the old settings.
      </p>

      {/* ---- body: index + sections ------------------------------------- */}
      <div className="iv-body">
        <nav className="iv-nav" aria-label="Sections">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className="iv-nav-item" aria-current={active === s.id ? "true" : undefined} onClick={() => jump(s.id)}>
              <span className="iv-nav-icon">
                <NavIcon name={s.icon} size={16} />
              </span>
              <span className="iv-nav-text">
                <span className="iv-nav-label">{s.label}</span>
                <span className="iv-nav-sub">{s.sub}</span>
              </span>
            </button>
          ))}
          <div className="iv-nav-fixed">
            <NavIcon name="lock" size={13} />
            <span>
              <b>Always true, on every call.</b> Consent, one question at a time, no commitments, no personal-life questions.{" "}
              <a href={`#${uid}-sec-fixed`}>Read the full list</a>.
            </span>
          </div>
        </nav>

        <div className="iv-main" ref={mainRef}>
          {/* ---- Basics ----------------------------------------------------- */}
          <section className="card iv-card" id={`${uid}-sec-basics`} data-section="basics" aria-labelledby={`${uid}-basics`}>
            <header className="iv-card-head">
              <span className="iv-icon">
                <NavIcon name="sliders" size={17} />
              </span>
              <div>
                <h3 id={`${uid}-basics`}>Basics</h3>
                <p>How long the call runs and how many questions it holds. Available on every plan.</p>
              </div>
            </header>

            <div className="iv-grid3">
              <Stepper id={`${uid}-len`} label="Length" unit="min" min={2} max={90} value={draft.durationMinutes} disabled={locked} onChange={(v) => set("durationMinutes", v)} />
              <Stepper id={`${uid}-qmin`} label="Minimum questions" min={1} max={40} value={draft.minQuestions} disabled={locked} onChange={(v) => set("minQuestions", v)} />
              <Stepper id={`${uid}-qmax`} label="Maximum questions" min={1} max={40} value={draft.maxQuestions} disabled={locked} onChange={(v) => set("maxQuestions", v)} />
            </div>

            <div className="iv-field">
              <div className="iv-field-row">
                <label>Difficulty</label>
                {!data.tuningAllowed && <span className="iv-lockchip">Tuning</span>}
              </div>
              <div className="iv-levels" role="radiogroup" aria-label="Difficulty">
                {DIFFICULTY.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    role="radio"
                    aria-checked={draft.difficulty === d.value}
                    className="iv-level"
                    disabled={tuningLocked}
                    onClick={() => set("difficulty", d.value)}
                  >
                    <span className="iv-level-bars" aria-hidden="true">
                      {[1, 2, 3, 4].map((n) => (
                        <i key={n} className={n <= d.level ? "on" : ""} />
                      ))}
                    </span>
                    <b>{d.label}</b>
                  </button>
                ))}
              </div>
              <p className="iv-hint">{diff.hint}</p>
            </div>

            <div className="iv-field">
              <div className="iv-field-row">
                <label htmlFor={`${uid}-focus`}>Focus areas</label>
                {!data.tuningAllowed && <span className="iv-lockchip">Tuning</span>}
              </div>
              <div className="iv-input-icon">
                <NavIcon name="sparkles" size={15} />
                <input id={`${uid}-focus`} value={focusText} disabled={tuningLocked} placeholder="cold calling, handling objections" onChange={(e) => setFocusText(e.target.value)} />
              </div>
              <p className="iv-hint">Comma separated. Questions lean towards these. Leave blank to follow the CV.</p>
            </div>
          </section>

          {/* ---- Screeners -------------------------------------------------- */}
          <section className="card iv-card" id={`${uid}-sec-screeners`} data-section="screeners" aria-labelledby={`${uid}-scr`}>
            <header className="iv-card-head">
              <span className="iv-icon">
                <NavIcon name="listChecks" size={17} />
              </span>
              <div>
                <h3 id={`${uid}-scr`}>Screeners Pratibha always asks</h3>
                <p>The practical questions that decide whether a hire can actually happen. Each adds roughly half a minute.</p>
              </div>
              <span className="iv-head-aside">
                {screenersOn} of {SCREENERS.length} on
              </span>
            </header>
            <div className="iv-tiles">
              {SCREENERS.map((s) => {
                const on = Boolean(draft[s.field]);
                return (
                  <button key={s.field} type="button" role="switch" aria-checked={on} className={`iv-tile${on ? " on" : ""}`} disabled={tuningLocked} onClick={() => set(s.field, !on as never)}>
                    <span className="iv-tile-icon">
                      <NavIcon name={s.icon} size={16} />
                    </span>
                    <span className="iv-tile-text">
                      <b>{s.label}</b>
                      <small>{s.why}</small>
                    </span>
                    <span className="iv-switch" aria-hidden="true">
                      <i />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* ---- Salary policy ---------------------------------------------- */}
          <section className="card iv-card" id={`${uid}-sec-salary`} data-section="salary" aria-labelledby={`${uid}-sal`}>
            <header className="iv-card-head">
              <span className="iv-icon">
                <NavIcon name="wallet" size={17} />
              </span>
              <div>
                <h3 id={`${uid}-sal`}>Salary policy</h3>
                <p>
                  Applies when salary is asked.{" "}
                  {job ? (
                    job.salaryMax ? (
                      <>
                        This job&apos;s band: <b>{job.salaryMin ? `${rupees(job.salaryMin)} to ` : "up to "}{rupees(job.salaryMax)}</b> a year.
                      </>
                    ) : (
                      <>
                        This job has no band yet. <Link href={`/${tenant}/jobs/${job.id}/edit`}>Set one on the role</Link>.
                      </>
                    )
                  ) : (
                    "The band comes from each job."
                  )}
                </p>
              </div>
            </header>
            <SwitchRow id={`${uid}-band`} checked={draft.shareBand} disabled={tuningLocked} label="Share the role's salary band with the candidate" hint="So nobody wastes a round on a mismatch." onChange={(v) => set("shareBand", v)} />
            <div className="iv-field">
              <label>If their expectation is above the band</label>
              <div className="iv-options" role="radiogroup" aria-label="If their expectation is above the band">
                {MISMATCH.map((m) => (
                  <button key={m.value} type="button" role="radio" aria-checked={draft.mismatchAction === m.value} className="iv-option" disabled={tuningLocked} onClick={() => set("mismatchAction", m.value)}>
                    <span className="iv-option-icon">
                      <NavIcon name={m.icon} size={15} />
                    </span>
                    <span className="iv-option-text">
                      <b>{m.label}</b>
                      <small>{m.hint}</small>
                    </span>
                    <span className="iv-radio" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
            <p className="iv-quiet">
              <NavIcon name="lock" size={13} /> Pratibha never negotiates pay or makes commitments. Numbers are collected and checked against the band; the deciding stays with your team.
            </p>
          </section>

          {/* ---- Conversation ----------------------------------------------- */}
          <section className="card iv-card" id={`${uid}-sec-conversation`} data-section="conversation" aria-labelledby={`${uid}-conv`}>
            <header className="iv-card-head">
              <span className="iv-icon">
                <NavIcon name="message" size={17} />
              </span>
              <div>
                <h3 id={`${uid}-conv`}>The conversation</h3>
                <p>How the call opens and closes.</p>
              </div>
            </header>
            <SwitchRow id={`${uid}-intro`} checked={draft.introduceRole} disabled={locked} label="Introduce the role before the questions begin" hint="A half minute summary of the JD, so both sides talk about the same job." cost="½ min" onChange={(v) => set("introduceRole", v)} />
            <SwitchRow id={`${uid}-cq`} checked={draft.candidateQuestions} disabled={locked} label="Invite the candidate's questions at the end" hint="Answered from the JD; anything else is taken down for your team." cost="1 min" onChange={(v) => set("candidateQuestions", v)} />
            <div className="iv-switch-row">
              <span className="iv-switch-text">
                <label htmlFor={`${uid}-hb`}>Tell them when they will hear back</label>
                <span className="iv-hint iv-inline">
                  Within
                  <input
                    className="iv-days"
                    type="number"
                    min={1}
                    max={30}
                    value={draft.hearBackDays ?? ""}
                    disabled={locked || draft.hearBackDays === null}
                    aria-label="Working days until candidates hear back"
                    onChange={(e) => set("hearBackDays", e.target.value ? Number(e.target.value) : 1)}
                  />
                  working days.
                </span>
              </span>
              <button id={`${uid}-hb`} type="button" role="switch" aria-checked={draft.hearBackDays !== null} className="iv-switch" disabled={locked} onClick={() => set("hearBackDays", draft.hearBackDays === null ? 3 : null)}>
                <i />
              </button>
            </div>
          </section>

          {/* ---- Your questions --------------------------------------------- */}
          <section className="card iv-card" id={`${uid}-sec-questions`} data-section="questions" aria-labelledby={`${uid}-own`}>
            <header className="iv-card-head">
              <span className="iv-icon">
                <NavIcon name="sparkles" size={17} />
              </span>
              <div>
                <h3 id={`${uid}-own`}>Your questions</h3>
                <p>Asked word for word in every interview for this scope. {maxCustom} at most, because each costs a minute.</p>
              </div>
              <span className="iv-head-aside">
                {questionsFilled} of {maxCustom}
              </span>
            </header>
            <ol className="iv-questions">
              {questions.slice(0, maxCustom).map((q, i) => {
                const bad = guardrailOn(q) || errorField === `customQuestions.${i}`;
                return (
                  <li key={i} className={bad ? "bad" : ""}>
                    <span className="iv-qnum">{i + 1}</span>
                    <div className="iv-qbody">
                      <input
                        value={q}
                        disabled={tuningLocked}
                        maxLength={300}
                        placeholder={i === 0 ? "Add a question, for example: Walk me through a deal you lost and what you would do differently." : i === 1 ? "Add a second question" : "Add a third question"}
                        aria-label={`Custom question ${i + 1}`}
                        aria-invalid={bad || undefined}
                        aria-describedby={bad ? `${uid}-q${i}-err` : undefined}
                        onChange={(e) => setQuestion(i, e.target.value)}
                      />
                      {bad && (
                        <p id={`${uid}-q${i}-err`} className="iv-error" role="alert">
                          <NavIcon name="alert" size={13} /> {GUARDRAIL_ERROR}
                        </p>
                      )}
                    </div>
                    {q.trim() && !bad && <span className="iv-cost">1 min</span>}
                  </li>
                );
              })}
            </ol>
          </section>

          {/* ---- Identity and tone ------------------------------------------ */}
          <section className="card iv-card" id={`${uid}-sec-identity`} data-section="identity" aria-labelledby={`${uid}-id`}>
            <header className="iv-card-head">
              <span className="iv-icon">
                <NavIcon name="interview" size={17} />
              </span>
              <div>
                <h3 id={`${uid}-id`}>Identity and tone</h3>
                <p>Who the candidate hears from, and anything else in your words.</p>
              </div>
            </header>
            <div className="iv-grid2">
              <div className="iv-field">
                <label htmlFor={`${uid}-agn`}>Agent name</label>
                <div className="iv-input-icon">
                  <NavIcon name="interview" size={15} />
                  <input id={`${uid}-agn`} value={draft.agentName ?? ""} placeholder="Pratibha" maxLength={60} disabled={locked} onChange={(e) => set("agentName", e.target.value)} />
                </div>
                <p className="iv-hint">How the interviewer introduces herself.</p>
              </div>
              <div className="iv-field">
                <label htmlFor={`${uid}-hu`}>Hiring under</label>
                <div className="iv-input-icon">
                  <NavIcon name="building" size={15} />
                  <input id={`${uid}-hu`} value={draft.companyName ?? ""} placeholder={data.tenantName} maxLength={120} disabled={locked} onChange={(e) => set("companyName", e.target.value)} />
                </div>
                <p className="iv-hint">
                  The name spoken on calls. The legal name on invoices lives in <Link href={`/${tenant}/settings/company`}>Company profile</Link>.
                </p>
              </div>
            </div>
            <div className="iv-field">
              <div className="iv-field-row">
                <label htmlFor={`${uid}-else`}>Anything else, in your words</label>
                {!data.tuningAllowed && <span className="iv-lockchip">Tuning</span>}
              </div>
              <textarea
                id={`${uid}-else`}
                rows={4}
                value={draft.instructionText}
                disabled={tuningLocked}
                aria-describedby={`${uid}-else-h`}
                aria-invalid={guardrailOn(draft.instructionText) || errorField === "instructionText" || undefined}
                placeholder="Be warm and concise. This is a target driven role, so probe numbers when they come up."
                onChange={(e) => set("instructionText", e.target.value)}
              />
              {(guardrailOn(draft.instructionText) || errorField === "instructionText") && (
                <p className="iv-error" role="alert">
                  <NavIcon name="alert" size={13} /> {GUARDRAIL_ERROR}
                </p>
              )}
              <p id={`${uid}-else-h`} className="iv-hint">
                Tone and special cases. For anything covered by a switch above, prefer the switch; it is followed more reliably than prose.
              </p>
            </div>
          </section>

          {/* ---- Always true ------------------------------------------------- */}
          <section className="iv-fixed" id={`${uid}-sec-fixed`} aria-labelledby={`${uid}-fixed`}>
            <span className="iv-fixed-icon">
              <NavIcon name="shield" size={18} />
            </span>
            <div>
              <h3 id={`${uid}-fixed`}>
                Always true, on every call <span className="badge badge-neutral">Fixed</span>
              </h3>
              <p>{ALWAYS_TRUE}</p>
            </div>
          </section>

          {error && errorField && (
            <div className="notice notice-error" role="alert">
              {error}
            </div>
          )}
        </div>
      </div>

      {/* ---- save bar ------------------------------------------------------ */}
      {!locked && (
        <div className={`iv-savebar${dirty ? " show" : ""}`} aria-live="polite">
          <span className="iv-savebar-text">
            <span className="iv-dot" />
            Unsaved changes
            {anyGuardrail && <span className="iv-savebar-err"> · a question touches a personal topic</span>}
            {plan.over && !anyGuardrail && <span className="iv-savebar-warn"> · over length, will trim on the call</span>}
          </span>
          <span className="iv-savebar-actions">
            <button type="button" className="sm" onClick={discard} disabled={saving}>
              Discard
            </button>
            <button type="button" className="primary" onClick={save} disabled={saving || anyGuardrail || !dirty} title="Save (⌘S)">
              {saving ? (
                <>
                  <span className="iv-spinner" /> Saving…
                </>
              ) : (
                <>
                  <NavIcon name="check" size={14} /> {scope ? `Save for ${job?.title ?? "this job"}` : "Save workspace default"}
                </>
              )}
            </button>
          </span>
        </div>
      )}

      {showOverrides && (
        <Dialog title="Jobs with their own settings" onClose={() => setShowOverrides(false)}>
          <ul className="iv-overrides">
            {overriding.map((j) => (
              <li key={j.id}>
                <span className="iv-override-icon">
                  <NavIcon name="jobs" size={15} />
                </span>
                <span className="iv-override-title">{j.title}</span>
                <button
                  type="button"
                  className="sm"
                  onClick={() => {
                    setScope(j.id);
                    setShowOverrides(false);
                  }}
                >
                  Open
                </button>
                {!locked && (
                  <button type="button" className="ghost sm" onClick={() => revertToDefault(j.id)}>
                    Use default
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {toast.node}
    </div>
  );
}

/** A number with minus and plus, clamped to its range. */
function Stepper({ id, label, unit, min, max, value, disabled, onChange }: { id: string; label: string; unit?: string; min: number; max: number; value: number; disabled?: boolean; onChange: (v: number) => void }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <div className="iv-field">
      <label htmlFor={id}>{label}</label>
      <div className="iv-stepper">
        <button type="button" aria-label={`Decrease ${label}`} disabled={disabled || value <= min} onClick={() => onChange(clamp(Number(value) - 1))}>
          <NavIcon name="minus" size={14} />
        </button>
        <input id={id} type="number" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} onBlur={(e) => onChange(clamp(Number(e.target.value) || min))} />
        {unit && <span className="iv-stepper-unit">{unit}</span>}
        <button type="button" aria-label={`Increase ${label}`} disabled={disabled || value >= max} onClick={() => onChange(clamp(Number(value) + 1))}>
          <NavIcon name="plus" size={14} />
        </button>
      </div>
    </div>
  );
}

/** A labelled on/off switch with its explanation and, where it has one, its time cost. */
function SwitchRow({ id, checked, disabled, label, hint, cost, onChange }: { id: string; checked: boolean; disabled?: boolean; label: string; hint?: string; cost?: string; onChange: (v: boolean) => void }) {
  return (
    <div className="iv-switch-row">
      <span className="iv-switch-text">
        <label htmlFor={id}>
          {label}
          {cost && checked && <span className="iv-cost">{cost}</span>}
        </label>
        {hint && <span className="iv-hint">{hint}</span>}
      </span>
      <button id={id} type="button" role="switch" aria-checked={checked} className="iv-switch" disabled={disabled} onClick={() => onChange(!checked)}>
        <i />
      </button>
    </div>
  );
}
