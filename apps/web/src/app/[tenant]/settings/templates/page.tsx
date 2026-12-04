"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_OUTREACH_TEMPLATES } from "@pratibha/shared";
import Markdown from "@/components/Markdown";
import { NavIcon, type NavIconName } from "@/components/NavIcons";
import { useToast } from "@/components/Toast";
import { useCopy } from "@/lib/copy-client";
import { renderTemplate } from "@/lib/templates";

type TemplateType = "interview_invite" | "rejection" | "reminder";

interface OutreachTemplate {
  id: string;
  type: TemplateType;
  subject: string;
  bodyMd: string;
}

type Draft = Pick<OutreachTemplate, "subject" | "bodyMd">;

/** The factory text, from the same list every new workspace is seeded with. */
const DEFAULTS: Record<TemplateType, Draft> = Object.fromEntries(
  DEFAULT_OUTREACH_TEMPLATES.map((d) => [d.type, { subject: d.subject, bodyMd: d.bodyMd }])
) as Record<TemplateType, Draft>;

const TYPES: TemplateType[] = ["interview_invite", "rejection", "reminder"];

/** Labels, the moment each one goes out, and an icon. Presentational only. */
const TYPE_META: Record<TemplateType, { label: string; when: string; icon: NavIconName; tone: string }> = {
  interview_invite: {
    label: "Interview invite",
    when: "Sent to every approved candidate when you click Send invites on a shortlist.",
    icon: "send",
    tone: "accent",
  },
  rejection: {
    label: "Rejection",
    when: "Offered as a starting point when you email a candidate who won't move forward.",
    icon: "xcircle",
    tone: "danger",
  },
  reminder: {
    label: "Reminder",
    when: "Offered as a starting point when you nudge a candidate who hasn't called yet.",
    icon: "bell",
    tone: "warning",
  },
};

/**
 * What each placeholder becomes, in the order they are most used. These are
 * the keys renderTemplate() is given at send time; anything else is replaced
 * with nothing, which is why the editor flags unknown ones.
 */
const PLACEHOLDERS: { key: string; label: string; sample: string }[] = [
  { key: "candidateName", label: "Candidate's name", sample: "Priya Sharma" },
  { key: "jobTitle", label: "Job title", sample: "Senior Backend Engineer" },
  { key: "companyName", label: "Your company", sample: "" },
  { key: "pratibhaNumber", label: "Pratibha's phone number", sample: "+91 80317 05255" },
  { key: "referenceCode", label: "Candidate's reference code", sample: "PRT-4921" },
];
const KNOWN_KEYS = new Set(PLACEHOLDERS.map((p) => p.key));

const SUBJECT_MAX = 300;

function unknownPlaceholders(draft: Draft): string[] {
  const found: string[] = [];
  const pattern = /\{\{(\w+)\}\}/g;
  for (const text of [draft.subject, draft.bodyMd]) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      if (!KNOWN_KEYS.has(match[1]) && found.indexOf(match[1]) === -1) found.push(match[1]);
    }
    pattern.lastIndex = 0;
  }
  return found;
}

const same = (a: Draft, b: Draft) => a.subject === b.subject && a.bodyMd === b.bodyMd;

/**
 * The three emails Pratibha sends candidates, side by side with an editor.
 *
 * A list on the left shows every template with its state at a glance, so
 * someone checking "did we change the rejection wording?" gets the answer
 * without opening each one. The editor on the right keeps the raw markdown
 * (that is what is stored and sent) but adds a Preview that renders it as the
 * candidate will read it, with sample values in the placeholders, because a
 * template full of {{braces}} is hard to proofread.
 *
 * Drafts are tracked per template against what the server last returned, so
 * switching templates never loses an edit and Save only lights up when there
 * is something to save.
 */
export default function TemplatesPage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const { tenant } = params;
  const toast = useToast();

  const [saved, setSaved] = useState<Partial<Record<TemplateType, OutreachTemplate>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<TemplateType, Draft>>>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<TemplateType | null>(null);
  const [active, setActive] = useState<TemplateType>("interview_invite");
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [companyName, setCompanyName] = useState<string>("");

  const subjectRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const lastField = useRef<"subject" | "bodyMd">("bodyMd");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/${tenant}/outreach-templates`, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.message || "Could not load the templates");
        return data as { templates?: OutreachTemplate[] };
      })
      .then((data) => {
        if (cancelled) return;
        const next: Partial<Record<TemplateType, OutreachTemplate>> = {};
        for (const row of data.templates ?? []) next[row.type] = row;
        // A workspace seeded before a type existed still gets an editor for it,
        // showing the factory text; saving it tells them the row is missing.
        for (const type of TYPES) {
          if (!next[type]) next[type] = { id: "", type, ...DEFAULTS[type] };
        }
        setSaved(next);
        setDrafts(Object.fromEntries(TYPES.map((type) => [type, { subject: next[type]!.subject, bodyMd: next[type]!.bodyMd }])));
        setLoaded(true);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });

    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.user?.tenant?.name) setCompanyName(d.user.tenant.name);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [tenant]);

  const draft = drafts[active];
  const base = saved[active];
  const isDirty = (type: TemplateType) => !!drafts[type] && !!saved[type] && !same(drafts[type]!, saved[type]!);
  const isCustomised = (type: TemplateType) => !!drafts[type] && !same(drafts[type]!, DEFAULTS[type]);
  const dirtyCount = TYPES.filter(isDirty).length;

  function update(field: keyof Draft, value: string) {
    setDrafts((prev) => ({ ...prev, [active]: { ...(prev[active] ?? DEFAULTS[active]), [field]: value } }));
  }

  /** Put a placeholder at the caret of whichever field was last used. */
  function insertPlaceholder(key: string) {
    const token = `{{${key}}}`;
    const field = lastField.current;
    const el = field === "subject" ? subjectRef.current : bodyRef.current;
    const current = draft?.[field] ?? "";
    if (!el) {
      update(field, current + token);
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    update(field, current.slice(0, start) + token + current.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  const save = useCallback(
    async (type: TemplateType) => {
      const d = drafts[type];
      if (!d || saving) return;
      if (!d.subject.trim() || !d.bodyMd.trim()) {
        setError("A template needs both a subject and a body.");
        return;
      }
      setSaving(type);
      setError(null);
      try {
        const res = await fetch(`/api/${tenant}/outreach-templates`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, subject: d.subject, bodyMd: d.bodyMd }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.message || "Could not save the template");
          return;
        }
        const row: OutreachTemplate = data.template ?? { ...(saved[type] ?? { id: "", type }), ...d };
        setSaved((prev) => ({ ...prev, [type]: { ...row, type } }));
        setDrafts((prev) => ({ ...prev, [type]: { subject: row.subject, bodyMd: row.bodyMd } }));
        toast.show(`${TYPE_META[type].label} saved`);
      } finally {
        setSaving(null);
      }
    },
    [drafts, saved, saving, tenant, toast]
  );

  // Cmd/Ctrl+S saves the template being edited, as it does in any editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (isDirty(active)) void save(active);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, drafts, saved, save]);

  // Leaving the page with unsaved edits gets the browser's own prompt.
  useEffect(() => {
    if (dirtyCount === 0) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirtyCount]);

  const sampleVars = useMemo(
    () => Object.fromEntries(PLACEHOLDERS.map((p) => [p.key, p.key === "companyName" ? companyName || "Your company" : p.sample])),
    [companyName]
  );
  const unknown = draft ? unknownPlaceholders(draft) : [];
  const meta = TYPE_META[active];
  const subjectLeft = SUBJECT_MAX - (draft?.subject.length ?? 0);

  return (
    <div className="tp">
      <div className="page-head tp-head">
        <div>
          <h1>{t("copy.portal.settings.templates.title")}</h1>
          <p className="muted">{t("copy.portal.settings.templates.intro")}</p>
        </div>
        {dirtyCount > 0 && (
          <span className="tp-dirty-pill">
            <span className="tp-dot" />
            {dirtyCount === 1 ? "1 template has unsaved changes" : `${dirtyCount} templates have unsaved changes`}
          </span>
        )}
      </div>

      {error && (
        <div className="notice notice-error tp-notice" role="alert">
          {error}
        </div>
      )}

      <div className="tp-layout">
        {/* ---- the list ---------------------------------------------------- */}
        <nav className="tp-list" aria-label="Templates">
          {TYPES.map((type) => {
            const m = TYPE_META[type];
            const d = drafts[type];
            const current = type === active;
            return (
              <button
                key={type}
                type="button"
                className="tp-item"
                data-tone={m.tone}
                aria-current={current ? "true" : undefined}
                onClick={() => setActive(type)}
              >
                <span className="tp-item-icon">
                  <NavIcon name={m.icon} size={18} />
                </span>
                <span className="tp-item-body">
                  <span className="tp-item-title">
                    {m.label}
                    {isDirty(type) && <span className="tp-dot" title="Unsaved changes" />}
                  </span>
                  <span className="tp-item-subject">{loaded ? d?.subject || "No subject" : "Loading…"}</span>
                  <span className="tp-item-meta">
                    {loaded && (
                      <span className={`badge ${isCustomised(type) ? "badge-accent" : "badge-neutral"}`}>
                        {isCustomised(type) ? "Customised" : "Default"}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            );
          })}

          <div className="tp-list-note">
            <NavIcon name="alert" size={14} />
            <span>
              Invites go out automatically. Rejections and reminders are drafts for the email dialog on a candidate&apos;s
              profile, where you can still edit them before sending.
            </span>
          </div>
        </nav>

        {/* ---- the editor -------------------------------------------------- */}
        <section className="tp-editor card" aria-labelledby="tp-editor-title">
          <header className="tp-editor-head">
            <div className="tp-editor-title" data-tone={meta.tone}>
              <span className="tp-item-icon">
                <NavIcon name={meta.icon} size={18} />
              </span>
              <div>
                <h2 id="tp-editor-title">{meta.label}</h2>
                <p className="muted">{meta.when}</p>
              </div>
            </div>
            <div className="tp-seg" role="tablist" aria-label="Editor mode">
              <button type="button" role="tab" aria-selected={mode === "edit"} onClick={() => setMode("edit")}>
                <NavIcon name="pencil" size={14} /> Edit
              </button>
              <button type="button" role="tab" aria-selected={mode === "preview"} onClick={() => setMode("preview")}>
                <NavIcon name="eye" size={14} /> Preview
              </button>
            </div>
          </header>

          {!loaded || !draft ? (
            <div className="tp-skeleton" aria-busy="true">
              <div />
              <div />
              <div />
            </div>
          ) : mode === "edit" ? (
            <div className="tp-form">
              <div className="tp-field">
                <div className="tp-field-row">
                  <label htmlFor="tp-subject">Subject</label>
                  <span className={`tp-count${subjectLeft < 0 ? " over" : ""}`}>
                    {draft.subject.length} / {SUBJECT_MAX}
                  </span>
                </div>
                <input
                  id="tp-subject"
                  ref={subjectRef}
                  type="text"
                  value={draft.subject}
                  maxLength={SUBJECT_MAX}
                  onFocus={() => (lastField.current = "subject")}
                  onChange={(e) => update("subject", e.target.value)}
                  placeholder="Interview invite from {{companyName}}"
                />
              </div>

              <div className="tp-field">
                <div className="tp-field-row">
                  <label htmlFor="tp-body">Body</label>
                  <span className="tp-count">Markdown · line breaks are kept</span>
                </div>
                <textarea
                  id="tp-body"
                  ref={bodyRef}
                  value={draft.bodyMd}
                  rows={14}
                  spellCheck
                  onFocus={() => (lastField.current = "bodyMd")}
                  onChange={(e) => update("bodyMd", e.target.value)}
                />
              </div>

              <div className="tp-placeholders">
                <div className="tp-placeholders-head">
                  <b>Insert a placeholder</b>
                  <span className="muted">Filled in for each candidate when the email is sent.</span>
                </div>
                <div className="tp-chips">
                  {PLACEHOLDERS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      className="tp-chip"
                      title={`${p.label} — e.g. ${p.key === "companyName" ? companyName || "Your company" : p.sample}`}
                      onClick={() => insertPlaceholder(p.key)}
                    >
                      <NavIcon name="plus" size={12} />
                      <code>{`{{${p.key}}}`}</code>
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
                {unknown.length > 0 && (
                  <div className="tp-warn" role="status">
                    <NavIcon name="alert" size={14} />
                    <span>
                      {unknown.length === 1 ? "Unknown placeholder" : "Unknown placeholders"}{" "}
                      {unknown.map((k, i) => (
                        <span key={k}>
                          {i > 0 && ", "}
                          <code>{`{{${k}}}`}</code>
                        </span>
                      ))}{" "}
                      — these are sent as blank. Check the spelling against the list above.
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="tp-preview">
              <div className="tp-preview-note">
                <NavIcon name="eye" size={14} />
                Shown with sample values. Each candidate receives their own name, job and reference code.
              </div>
              <div className="tp-mail">
                <div className="tp-mail-head">
                  <div className="tp-mail-avatar">{(companyName || "P").slice(0, 1).toUpperCase()}</div>
                  <div className="tp-mail-meta">
                    <div className="tp-mail-from">
                      <b>{companyName || "Your company"} Hiring</b>
                      <span className="muted"> via Pratibha</span>
                    </div>
                    <div className="muted">to {sampleVars.candidateName}</div>
                  </div>
                </div>
                <h3 className="tp-mail-subject">{renderTemplate(draft.subject, sampleVars) || <span className="muted">(no subject)</span>}</h3>
                <Markdown source={renderTemplate(draft.bodyMd, sampleVars)} className="tp-mail-body" />
              </div>
            </div>
          )}

          <footer className="tp-editor-foot">
            <div className="tp-foot-left">
              {loaded && draft && isCustomised(active) && (
                <button
                  type="button"
                  className="ghost sm"
                  onClick={() => setDrafts((prev) => ({ ...prev, [active]: { ...DEFAULTS[active] } }))}
                  title="Put back the text every new workspace starts with. Nothing is saved until you click Save."
                >
                  <NavIcon name="rotate" size={14} /> Reset to default
                </button>
              )}
              {base?.id === "" && loaded && (
                <span className="muted tp-foot-hint">This template is not set up for your workspace yet.</span>
              )}
            </div>
            <div className="tp-foot-right">
              {isDirty(active) && (
                <button
                  type="button"
                  className="sm"
                  onClick={() => setDrafts((prev) => ({ ...prev, [active]: { subject: base!.subject, bodyMd: base!.bodyMd } }))}
                  disabled={saving === active}
                >
                  Discard changes
                </button>
              )}
              <button
                type="button"
                className="primary"
                onClick={() => save(active)}
                disabled={!loaded || !isDirty(active) || saving === active}
                title={isDirty(active) ? "Save (⌘S)" : "No changes to save"}
              >
                {saving === active ? (
                  <>
                    <span className="tp-spinner" /> Saving…
                  </>
                ) : isDirty(active) ? (
                  <>
                    <NavIcon name="check" size={14} /> Save template
                  </>
                ) : (
                  <>
                    <NavIcon name="check" size={14} /> Saved
                  </>
                )}
              </button>
            </div>
          </footer>
        </section>
      </div>

      {toast.node}
    </div>
  );
}
