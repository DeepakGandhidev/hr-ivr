"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { ActionMenu, Dialog, useToast } from "@/components/ui";

/** Copy strings, verbatim from the build request. */
const PUBLISH_CONFIRM = "Publish these prices? The website, the customer portal and Saarthi update together, and this is recorded.";
const SLASHED_RULE =
  "A slashed price shows struck through beside the sale price; the sale price is the only one ever charged or invoiced.";

type Fields = {
  priceInr: number;
  slashedPriceInr: number | null;
  minutes: number;
  screenings: number;
  jobLimit: number | null;
  visibility: "public" | "hidden";
};

/** What a plan row has saved for the catalogue: absent keys are the default. */
type Includes = { features: Partial<Record<string, boolean>>; limits: Partial<Record<string, number | null>> };

type Tiered<T> = Record<"starter" | "growth" | "scale", T>;
export type Catalogue = {
  features: { key: string; label: string; help: string; defaults: Tiered<boolean>; enforced: boolean; gate: string | null }[];
  limits: { key: string; label: string; unit: string; help: string; defaults: Tiered<number | null>; enforced: boolean }[];
};

type PlanCard = {
  key: string;
  name: string;
  version: number;
  live: Fields;
  draft: Fields | null;
  liveIncludes: Includes;
  draftIncludes: Includes | null;
  changes: string[];
  workspaces: number;
  mrr: number;
  grandfathered: number;
};

type Pack = { id: string; kind: "minutes" | "screenings"; quantity: number; priceInr: number; validityDays: number };

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const packName = (p: Pick<Pack, "kind" | "quantity">) => `${p.quantity.toLocaleString("en-IN")} ${p.kind === "minutes" ? "minutes" : "CV screenings"}`;

export function PlansBoard(props: {
  canEdit: boolean;
  canPublish: boolean;
  editRefusal: string;
  publishRefusal: string;
  lastPublished: string | null;
  pending: number;
  catalogue: Catalogue;
  plans: PlanCard[];
  packs: (Pack & { draft: (Pack & { retireOnPublish: boolean }) | null })[];
  newPacks: (Pack & { retireOnPublish: boolean })[];
  trial: FreePlan;
  trialDraft: FreePlan | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changes = [
    ...props.plans.filter((p) => p.draft).map((p) => `${p.name}: ${p.changes.join(", ")}`),
    ...props.packs.filter((p) => p.draft).map((p) => (p.draft!.retireOnPublish ? `${packName(p)} pack: off sale` : `${packName(p)} pack: ${packName(p.draft!)} at ${rupees(p.draft!.priceInr)}`)),
    ...props.newPacks.map((p) => `New pack: ${packName(p)} at ${rupees(p.priceInr)}`),
    ...(props.trialDraft ? [`Free plan: ${props.trialDraft.days} days, ${props.trialDraft.minutes} minutes, ${props.trialDraft.screenings} screenings, ${props.trialDraft.jobLimit} roles`] : []),
  ];

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: string }>("/api/pricing/publish");
      setConfirm(false);
      toast.show(res.message);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Plans and pricing</h1>
          <p className="page-sub">One table of truth. The website, the customer portal and Saarthi all read what you publish here.</p>
        </div>
        <div style={{ textAlign: "right" }}>
          <button className="btn btn-primary" style={{ padding: "11px 20px" }} onClick={() => setConfirm(true)}
            disabled={!props.canPublish || props.pending === 0} title={props.canPublish ? undefined : props.publishRefusal}>
            Publish pricing
          </button>
          <div className="hint" style={{ marginTop: 5 }}>
            {props.pending > 0
              ? `${props.pending} ${props.pending === 1 ? "draft" : "drafts"} waiting · live everywhere${props.lastPublished ? ` since ${props.lastPublished}` : ""}`
              : `Live everywhere${props.lastPublished ? ` · last published ${props.lastPublished}` : ""}`}
          </div>
        </div>
      </div>

      {!props.canEdit && <div className="notice">{props.editRefusal}</div>}
      {props.canEdit && !props.canPublish && <div className="notice">{props.publishRefusal} Your edits are saved as drafts for an Owner to publish.</div>}

      <div className="grid-3">
        {props.plans.map((p) => (
          <PlanEditor key={p.key} plan={p} catalogue={props.catalogue} canEdit={props.canEdit} onSaved={(m) => { toast.show(m); router.refresh(); }} />
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)", gap: 16 }}>
        <PacksCard packs={props.packs} newPacks={props.newPacks} canEdit={props.canEdit} onSaved={(m) => { toast.show(m); router.refresh(); }} />
        <TrialCard trial={props.trial} draft={props.trialDraft} canEdit={props.canEdit} onSaved={(m) => { toast.show(m); router.refresh(); }} />
      </div>

      <div className="notice">
        Publishing updates the website pricing page, the portal&apos;s Subscription page and Saarthi&apos;s answers in one step, and
        records who published and when. Until then, edits stay as drafts marked in amber. {SLASHED_RULE} Leaving the field blank
        shows no strike through at all.
      </div>

      {confirm && (
        <Dialog title="Publish pricing" onClose={() => setConfirm(false)} busy={busy}>
          <div className="dialog-body">{PUBLISH_CONFIRM}</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: "var(--ink-body)", display: "flex", flexDirection: "column", gap: 4 }}>
            {changes.map((c) => <li key={c}>{c}</li>)}
          </ul>
          <div className="hint">Existing customers keep their price; the change applies to new signups.</div>
          {error && <div className="error-text" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="btn" onClick={() => setConfirm(false)} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" onClick={publish} disabled={busy}>{busy ? "Publishing…" : "Publish"}</button>
          </div>
        </Dialog>
      )}
      {toast.node}
    </>
  );
}

type IncludesForm = { features: Record<string, "default" | "on" | "off">; limits: Record<string, string> };

function includesForm(c: Catalogue, inc: Includes): IncludesForm {
  return {
    features: Object.fromEntries(
      c.features.map((f) => [f.key, inc.features[f.key] === undefined ? "default" : inc.features[f.key] ? "on" : "off"])
    ),
    limits: Object.fromEntries(
      c.limits.map((l) => [l.key, !(l.key in inc.limits) ? "" : inc.limits[l.key] === null ? "Unlimited" : String(inc.limits[l.key])])
    ),
  };
}

function parseIncludes(form: IncludesForm): Includes {
  const features: Includes["features"] = {};
  for (const [k, v] of Object.entries(form.features)) if (v !== "default") features[k] = v === "on";
  const limits: Includes["limits"] = {};
  for (const [k, v] of Object.entries(form.limits)) {
    const t = v.trim();
    if (!t) continue;
    limits[k] = /^unl/i.test(t) ? null : Number(t.replace(/[^\d]/g, ""));
  }
  return { features, limits };
}

const featureSame = (a: Includes, b: Includes, k: string) => a.features[k] === b.features[k];
const limitSame = (a: Includes, b: Includes, k: string) => (k in a.limits) === (k in b.limits) && a.limits[k] === b.limits[k];

function PlanEditor({ plan, catalogue, canEdit, onSaved }: { plan: PlanCard; catalogue: Catalogue; canEdit: boolean; onSaved: (m: string) => void }) {
  const start = plan.draft ?? plan.live;
  const startIncludes = plan.draftIncludes ?? plan.liveIncludes;
  const [inc, setInc] = useState<IncludesForm>(includesForm(catalogue, startIncludes));
  const tier = (["starter", "growth", "scale"].includes(plan.key) ? plan.key : "starter") as keyof Tiered<boolean>;
  const [f, setF] = useState({
    priceInr: String(start.priceInr),
    slashedPriceInr: start.slashedPriceInr ? String(start.slashedPriceInr) : "",
    minutes: String(start.minutes),
    screenings: String(start.screenings),
    jobLimit: start.jobLimit === null ? "Unlimited" : String(start.jobLimit),
    visibility: start.visibility,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed: Fields = {
    priceInr: Number(f.priceInr.replace(/[^\d]/g, "")),
    slashedPriceInr: f.slashedPriceInr.trim() ? Number(f.slashedPriceInr.replace(/[^\d]/g, "")) : null,
    minutes: Number(f.minutes.replace(/[^\d]/g, "")),
    screenings: Number(f.screenings.replace(/[^\d]/g, "")),
    jobLimit: /^unl/i.test(f.jobLimit.trim()) || !f.jobLimit.trim() ? null : Number(f.jobLimit.replace(/[^\d]/g, "")),
    visibility: f.visibility,
  };
  const base = plan.draft ?? plan.live;
  const includes = parseIncludes(inc);
  const includesDirty =
    catalogue.features.some((f) => !featureSame(includes, startIncludes, f.key)) ||
    catalogue.limits.some((l) => !limitSame(includes, startIncludes, l.key));
  const dirty = (Object.keys(parsed) as (keyof Fields)[]).some((k) => parsed[k] !== base[k]) || includesDirty;
  const differsFromLive = (k: keyof Fields) => parsed[k] !== plan.live[k];

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: string }>(`/api/pricing/plans/${plan.key}`, { ...parsed, ...includes });
      onSaved(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    setBusy(true);
    try {
      const res = await api<{ message: string }>(`/api/pricing/plans/${plan.key}/discard`);
      onSaved(res.message);
      setF({
        priceInr: String(plan.live.priceInr),
        slashedPriceInr: plan.live.slashedPriceInr ? String(plan.live.slashedPriceInr) : "",
        minutes: String(plan.live.minutes),
        screenings: String(plan.live.screenings),
        jobLimit: plan.live.jobLimit === null ? "Unlimited" : String(plan.live.jobLimit),
        visibility: plan.live.visibility,
      });
      setInc(includesForm(catalogue, plan.liveIncludes));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const input = (k: keyof typeof f, label: string, extra?: string) => (
    <div>
      <label className="label" htmlFor={`${plan.key}-${k}`}>{label}</label>
      <input
        id={`${plan.key}-${k}`}
        className={`input sm${differsFromLive(k as keyof Fields) ? " draft" : ""}${extra ?? ""}`}
        value={f[k] as string}
        onChange={(e) => setF({ ...f, [k]: e.target.value })}
        disabled={!canEdit}
        aria-label={`${plan.name} ${label.toLowerCase()}`}
        placeholder={k === "slashedPriceInr" ? "None" : undefined}
      />
    </div>
  );

  return (
    <div className="card card-pad" style={{ padding: "18px 20px" }}>
      <div className="card-row">
        <div className="grow card-title">{plan.name}</div>
        {plan.draft ? <span className="chip sm chip-amber">Edited, not published</span> : <span className="chip sm chip-green">Live</span>}
      </div>
      <div className="grid-2" style={{ gap: 9 }}>
        {input("priceInr", "Sale price per month")}
        {input("slashedPriceInr", "Slashed price, optional", parsed.slashedPriceInr ? " struck" : "")}
        {input("minutes", "Interview minutes")}
        {input("screenings", "CV screenings")}
        {input("jobLimit", "Open jobs")}
        <div>
          <label className="label" htmlFor={`${plan.key}-visibility`}>Visibility</label>
          <select id={`${plan.key}-visibility`} className={`select input sm${differsFromLive("visibility") ? " draft" : ""}`} value={f.visibility}
            onChange={(e) => setF({ ...f, visibility: e.target.value as "public" | "hidden" })} disabled={!canEdit}>
            <option value="public">On sale</option>
            <option value="hidden">Hidden</option>
          </select>
        </div>
      </div>
      <details>
        <summary className="label" style={{ cursor: "pointer", fontSize: 12.5, color: "var(--ink-strong)", fontWeight: 700 }}>
          Features and limits ({catalogue.features.length + catalogue.limits.length}) · click to edit
        </summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 7, marginTop: 8 }}>
          {catalogue.features.map((ft) => {
            // Short, so the feature name keeps the room: the gate's detail is in the tooltip.
            const fallback = ft.gate ? `Default (${ft.gate.toLowerCase()})` : `Default: ${ft.defaults[tier] ? "on" : "off"}`;
            return (
              <div key={ft.key} className="card-row" style={{ gap: 8 }}>
                <label className="grow" htmlFor={`${plan.key}-f-${ft.key}`} title={ft.help} style={{ fontSize: 13 }}>
                  {ft.label}
                  {!ft.enforced && <span className="chip sm" style={{ marginLeft: 6 }} title="Nothing in the portal checks this yet. It describes the plan only.">Display only</span>}
                </label>
                <select
                  id={`${plan.key}-f-${ft.key}`}
                  className={`select input sm${featureSame(includes, plan.liveIncludes, ft.key) ? "" : " draft"}`}
                  style={{ width: "auto", maxWidth: 150 }}
                  title={ft.gate ? `Uses the Platform settings plan gate (${ft.gate}) until set here` : undefined}
                  value={inc.features[ft.key]}
                  onChange={(e) => setInc({ ...inc, features: { ...inc.features, [ft.key]: e.target.value as "default" | "on" | "off" } })}
                  disabled={!canEdit}
                  aria-label={`${plan.name} ${ft.label}`}
                >
                  <option value="default">{fallback}</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </div>
            );
          })}
          {catalogue.limits.map((l) => {
            const d = l.defaults[tier];
            return (
              <div key={l.key} className="card-row" style={{ gap: 8 }}>
                <label className="grow" htmlFor={`${plan.key}-l-${l.key}`} title={l.help} style={{ fontSize: 13 }}>
                  {l.label}
                  {!l.enforced && <span className="chip sm" style={{ marginLeft: 6 }}>Display only</span>}
                </label>
                <input
                  id={`${plan.key}-l-${l.key}`}
                  className={`input sm${limitSame(includes, plan.liveIncludes, l.key) ? "" : " draft"}`}
                  style={{ width: 130 }}
                  value={inc.limits[l.key]}
                  placeholder={`Default: ${d === null ? "unlimited" : d}`}
                  onChange={(e) => setInc({ ...inc, limits: { ...inc.limits, [l.key]: e.target.value } })}
                  disabled={!canEdit}
                  aria-label={`${plan.name} ${l.label.toLowerCase()}`}
                />
              </div>
            );
          })}
          <div className="hint">
            A number, or Unlimited. Blank keeps the default. Open jobs, minutes and screenings are the fields above.
            Display only entries describe the plan; nothing in the portal checks them yet. Like prices, a change applies to
            workspaces that join or switch to this plan after publishing; existing workspaces keep the version they are on.
          </div>
        </div>
      </details>
      {plan.draft ? (
        <div style={{ fontSize: 12.5, color: "var(--amber-ink)" }}>
          Draft change: {plan.changes.join(", ")}. Existing customers keep their price; the change applies to new signups.
        </div>
      ) : (
        <div className="cell-muted">
          {plan.workspaces} {plan.workspaces === 1 ? "workspace" : "workspaces"} on this plan · {rupees(plan.mrr)} MRR
          {plan.grandfathered ? ` · ${plan.grandfathered} on an earlier price` : ""}
        </div>
      )}
      {error && <div className="error-text" role="alert">{error}</div>}
      {canEdit && (dirty || plan.draft) && (
        <div className="card-row">
          {dirty && <button className="btn sm btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save draft"}</button>}
          {plan.draft && <button className="btn sm" onClick={discard} disabled={busy}>Discard draft</button>}
        </div>
      )}
    </div>
  );
}

function PacksCard({
  packs,
  newPacks,
  canEdit,
  onSaved,
}: {
  packs: (Pack & { draft: (Pack & { retireOnPublish: boolean }) | null })[];
  newPacks: (Pack & { retireOnPublish: boolean })[];
  canEdit: boolean;
  onSaved: (m: string) => void;
}) {
  const [editing, setEditing] = useState<{ replacesId: string | null; pack: Partial<Pack> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: string }>(path, body);
      setEditing(null);
      onSaved(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card card-pad" style={{ gap: 8 }}>
      <div className="card-row">
        <div className="grow card-title">Top up packs</div>
        {canEdit && (
          <button className="btn sm" onClick={() => setEditing({ replacesId: null, pack: { kind: "minutes", quantity: 100, priceInr: 2999, validityDays: 90 } })}>
            Add a pack
          </button>
        )}
      </div>
      {packs.map((p) => (
        <div key={p.id} className="card-row" style={{ fontSize: 13.5, padding: "8px 0", borderTop: "1px solid var(--line-soft)" }}>
          <span className="grow">
            <span className="cell-strong">{packName(p)}</span> · valid {p.validityDays} days
            {p.draft && (
              <span style={{ color: "var(--amber-ink)" }}>
                {" "}· draft: {p.draft.retireOnPublish ? "off sale" : `${packName(p.draft)}, ${rupees(p.draft.priceInr)}, ${p.draft.validityDays} days`}
              </span>
            )}
          </span>
          <span style={{ fontWeight: 600 }}>{rupees(p.priceInr)}</span>
          {p.draft ? <span className="chip sm chip-amber">Draft</span> : <span className="chip sm chip-green">Live</span>}
          {canEdit && (
            <ActionMenu label={`Actions for ${packName(p)}`}>
              <button onClick={() => setEditing({ replacesId: p.id, pack: { ...p } })}>Edit</button>
              <button className="danger" onClick={() => call(`/api/pricing/packs/${p.id}/retire`)}>Take off sale</button>
              {p.draft && <button onClick={() => call(`/api/pricing/packs/${p.draft!.id}/discard`)}>Discard draft</button>}
            </ActionMenu>
          )}
        </div>
      ))}
      {newPacks.map((p) => (
        <div key={p.id} className="card-row" style={{ fontSize: 13.5, padding: "8px 0", borderTop: "1px solid var(--line-soft)", color: "var(--amber-ink)" }}>
          <span className="grow"><b>{packName(p)}</b> · valid {p.validityDays} days · new</span>
          <span style={{ fontWeight: 600 }}>{rupees(p.priceInr)}</span>
          <span className="chip sm chip-amber">Draft</span>
          {canEdit && (
            <ActionMenu label={`Actions for draft ${packName(p)}`}>
              <button onClick={() => call(`/api/pricing/packs/${p.id}/discard`)}>Discard draft</button>
            </ActionMenu>
          )}
        </div>
      ))}
      {packs.length === 0 && newPacks.length === 0 && <div className="hint">No packs on sale.</div>}
      {error && !editing && <div className="error-text">{error}</div>}

      {editing && (
        <Dialog title={editing.replacesId ? "Change a pack" : "Add a pack"} onClose={() => setEditing(null)} busy={busy}>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="field">
              <label className="label" htmlFor="pk-kind">Pack of</label>
              <select id="pk-kind" className="select" value={editing.pack.kind}
                onChange={(e) => setEditing({ ...editing, pack: { ...editing.pack, kind: e.target.value as Pack["kind"] } })}>
                <option value="minutes">Interview minutes</option>
                <option value="screenings">CV screenings</option>
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="pk-qty">How many</label>
              <input id="pk-qty" className="input" inputMode="numeric" value={editing.pack.quantity ?? ""}
                onChange={(e) => setEditing({ ...editing, pack: { ...editing.pack, quantity: Number(e.target.value.replace(/\D/g, "")) } })} />
            </div>
            <div className="field">
              <label className="label" htmlFor="pk-price">Price, rupees before GST</label>
              <input id="pk-price" className="input" inputMode="numeric" value={editing.pack.priceInr ?? ""}
                onChange={(e) => setEditing({ ...editing, pack: { ...editing.pack, priceInr: Number(e.target.value.replace(/\D/g, "")) } })} />
            </div>
            <div className="field">
              <label className="label" htmlFor="pk-days">Valid for, days</label>
              <input id="pk-days" className="input" inputMode="numeric" value={editing.pack.validityDays ?? ""}
                onChange={(e) => setEditing({ ...editing, pack: { ...editing.pack, validityDays: Number(e.target.value.replace(/\D/g, "")) } })} />
            </div>
          </div>
          <div className="hint">Saved as a draft. It goes on sale with the next publish.</div>
          {error && <div className="error-text" role="alert">{error}</div>}
          <div className="dialog-actions">
            <button className="btn" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy}
              onClick={() => call("/api/pricing/packs", { ...editing.pack, replacesId: editing.replacesId })}>
              Save draft
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** The free plan's numbers, as stored on the trial. */
interface FreePlan {
  minutes: number;
  days: number;
  screenings: number;
  jobLimit: number;
}

const FREE_FIELDS: Array<{ key: keyof FreePlan; label: string }> = [
  { key: "days", label: "Days" },
  { key: "minutes", label: "Interview minutes" },
  { key: "screenings", label: "CV screenings" },
  { key: "jobLimit", label: "Open roles" },
];

/**
 * The free plan every signup starts on (stored as the trial). Edited like the
 * plans: a draft here, live on Publish.
 */
function TrialCard({
  trial,
  draft,
  canEdit,
  onSaved,
}: {
  trial: FreePlan;
  draft: FreePlan | null;
  canEdit: boolean;
  onSaved: (m: string) => void;
}) {
  const start = draft ?? trial;
  const [values, setValues] = useState<Record<keyof FreePlan, string>>({
    minutes: String(start.minutes),
    days: String(start.days),
    screenings: String(start.screenings),
    jobLimit: String(start.jobLimit),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = FREE_FIELDS.some(({ key }) => Number(values[key]) !== start[key]);

  async function call(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: string }>(path, body);
      onSaved(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card card-pad">
      <div className="card-row">
        <div className="grow card-title">Free plan</div>
        {draft ? <span className="chip sm chip-amber">Edited, not published</span> : <span className="chip sm chip-green">Live</span>}
      </div>
      <div className="grid-2" style={{ gap: 9 }}>
        {FREE_FIELDS.map(({ key, label }) => (
          <div key={key}>
            <label className="label" htmlFor={`free-${key}`}>{label}</label>
            <input
              id={`free-${key}`}
              className={`input sm${Number(values[key]) !== trial[key] ? " draft" : ""}`}
              value={values[key]}
              onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value.replace(/\D/g, "") }))}
              disabled={!canEdit}
            />
          </div>
        ))}
      </div>
      <div className="cell-muted">
        ₹0, no card needed. Every signup starts here; when the days run out the workspace is asked to pick a paid plan.
        Allowances apply to every workspace on the free plan once published; days to new signups.
      </div>
      <div className="hint">
        The free plan has no feature switches of its own: a free workspace is on Starter, so it gets Starter&apos;s features,
        with the free plan&apos;s own minutes, screenings and open roles.
      </div>
      {error && <div className="error-text">{error}</div>}
      {canEdit && (dirty || draft) && (
        <div className="card-row">
          {dirty && (
            <button
              className="btn sm btn-primary"
              disabled={busy}
              onClick={() =>
                call("/api/pricing/trial", {
                  minutes: Number(values.minutes),
                  days: Number(values.days),
                  screenings: Number(values.screenings),
                  jobLimit: Number(values.jobLimit),
                })
              }
            >
              Save draft
            </button>
          )}
          {draft && <button className="btn sm" disabled={busy} onClick={() => call("/api/pricing/trial/discard")}>Discard draft</button>}
        </div>
      )}
    </div>
  );
}
