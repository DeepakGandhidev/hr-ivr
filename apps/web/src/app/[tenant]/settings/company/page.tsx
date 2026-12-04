"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { copyText, useToast } from "@/components/Toast";
import { NavIcon, type NavIconName } from "@/components/NavIcons";
import { COMPANY_COPY, gstinMismatchWarning, gstinValidLine } from "@/lib/company-copy";
import { useCopy } from "@/lib/copy-client";

interface Profile {
  legalName: string | null;
  addressLine: string | null;
  city: string | null;
  pinCode: string | null;
  billingState: string | null;
  gstin: string | null;
  description: string | null;
  logoAssetId: string | null;
}

interface State {
  code: string;
  name: string;
}

interface Limits {
  legalName: number;
  addressLine: number;
  city: number;
  description: number;
  logoBytes: number;
}

const EMPTY: Profile = {
  legalName: null,
  addressLine: null,
  city: null,
  pinCode: null,
  billingState: null,
  gstin: null,
  description: null,
  logoAssetId: null,
};

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
const PIN_PATTERN = /^[1-9][0-9]{5}$/;

/** The fields the checklist counts, with where each one lives on the page. */
const CHECKLIST: { key: keyof Profile; label: string; field: string; icon: NavIconName }[] = [
  { key: "logoAssetId", label: "Logo", field: "co-logo", icon: "image" },
  { key: "description", label: "Company description", field: "co-desc", icon: "templates" },
  { key: "legalName", label: "Legal name", field: "co-lname", icon: "building" },
  { key: "gstin", label: "GSTIN", field: "co-gstin", icon: "receipt" },
  { key: "addressLine", label: "Registered address", field: "co-addr", icon: "mapPin" },
  { key: "billingState", label: "State", field: "co-state", icon: "globe" },
];

const same = (a: Profile, b: Profile) => (Object.keys(EMPTY) as (keyof Profile)[]).every((k) => (a[k] ?? null) === (b[k] ?? null));

/**
 * The company's own details — the entity, not the voice.
 *
 * The form on the left is what gets saved; the column on the right shows what
 * the same values turn into for other people: the careers page header a
 * candidate lands on, and the "Bill to" block printed on an invoice. Both
 * update as you type, which is the point — nobody should discover a typo in
 * their legal name on a tax invoice.
 *
 * One save for everything. The name here goes on invoices; the name Pratibha
 * says out loud is in Interview settings, and each side says so.
 */
export default function CompanyProfilePage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const { tenant } = params;
  const toast = useToast();

  const [profile, setProfile] = useState<Profile>(EMPTY);
  const [saved, setSaved] = useState<Profile>(EMPTY);
  const [states, setStates] = useState<State[]>([]);
  const [limits, setLimits] = useState<Limits>({ legalName: 200, addressLine: 300, city: 100, description: 600, logoBytes: 2 * 1024 * 1024 });
  const [workspaceName, setWorkspaceName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [careersUrl, setCareersUrl] = useState("");
  const [stateText, setStateText] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<"brand" | "invoice">("brand");

  // Section from the hash on load, and kept there as it changes.
  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "");
    if (fromHash === "brand" || fromHash === "invoice") setTab(fromHash);
  }, []);
  function switchTab(next: "brand" | "invoice") {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
  }

  const load = useCallback(async () => {
    const res = await fetch(`/api/${tenant}/company-profile`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Could not load the company profile");
      return;
    }
    const p = { ...EMPTY, ...data.profile };
    // A retry that succeeds clears whatever the failed attempt said.
    setError(null);
    setProfile(p);
    setSaved(p);
    setStateText(p.billingState ?? "");
    setStates(data.states ?? []);
    if (data.limits) setLimits(data.limits);
    setWorkspaceName(data.workspaceName ?? "");
    setCareersUrl(`${window.location.origin}/careers/${data.slug ?? tenant}`);
    setLoaded(true);
  }, [tenant]);

  useEffect(() => {
    load();
  }, [load]);

  function set<K extends keyof Profile>(key: K, value: Profile[K]) {
    setProfile((p) => ({ ...p, [key]: value }));
  }

  // --- GSTIN, live -----------------------------------------------------------
  const gstin = (profile.gstin ?? "").trim().toUpperCase();
  const gstinFormatOk = gstin === "" || GSTIN_PATTERN.test(gstin);
  const gstinState = gstin.length >= 2 ? states.find((s) => s.code === gstin.slice(0, 2)) ?? null : null;
  const selectedState = states.find((s) => s.name === profile.billingState) ?? null;
  const gstinMismatch = Boolean(gstin && gstinFormatOk && gstinState && selectedState && gstinState.code !== selectedState.code);

  // --- other field checks ------------------------------------------------------
  const pin = (profile.pinCode ?? "").trim();
  const pinOk = pin === "" || PIN_PATTERN.test(pin);
  const stateOk = stateText.trim() === "" || Boolean(states.find((s) => s.name === stateText.trim()));
  const descLength = (profile.description ?? "").length;
  const descOk = descLength <= limits.description;
  const canSave = gstinFormatOk && pinOk && stateOk && descOk && !saving;
  const dirty = loaded && !same(profile, saved);

  const stateOptions = useMemo(() => states.map((s) => ({ value: s.name, label: `${s.name} (${s.code})` })), [states]);

  // --- completeness ---------------------------------------------------------------
  const done = CHECKLIST.filter((c) => (profile[c.key] ?? "").toString().trim() !== "");
  const completeness = Math.round((done.length / CHECKLIST.length) * 100);

  function focusField(id: string) {
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    (el as HTMLElement | null)?.focus?.();
  }

  async function uploadLogo(file: File) {
    if (file.size > limits.logoBytes) {
      setError(`That file is over ${(limits.logoBytes / (1024 * 1024)).toFixed(0)} MB.`);
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "company_logo");
      const res = await fetch(`/api/${tenant}/assets`, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not upload that logo");
        return;
      }
      // Pinned immediately so the preview is of the saved logo, not of a local
      // object URL that would disagree with what candidates actually see.
      const patch = await fetch(`/api/${tenant}/company-profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoAssetId: data.asset.id }),
      });
      if (!patch.ok) {
        const body = await patch.json().catch(() => ({}));
        setError(body.message || "Logo uploaded but could not be saved");
        return;
      }
      set("logoAssetId", data.asset.id);
      setSaved((s) => ({ ...s, logoAssetId: data.asset.id }));
      toast.show("Logo updated");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeLogo() {
    setUploading(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/company-profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logoAssetId: null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not remove the logo");
        return;
      }
      set("logoAssetId", null);
      setSaved((s) => ({ ...s, logoAssetId: null }));
      toast.show("Logo removed. Candidates now see your company name.");
    } finally {
      setUploading(false);
    }
  }

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (!canSave || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/company-profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          legalName: profile.legalName?.trim() || null,
          addressLine: profile.addressLine?.trim() || null,
          city: profile.city?.trim() || null,
          pinCode: pin || null,
          billingState: stateText.trim() || null,
          gstin: gstin || null,
          description: profile.description?.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not save the company profile");
        return;
      }
      const p = { ...EMPTY, ...data.profile };
      setProfile(p);
      setSaved(p);
      setStateText(p.billingState ?? "");
      toast.show(data.warning ? "Saved, but the GSTIN and state disagree" : "Company profile saved");
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setProfile(saved);
    setStateText(saved.billingState ?? "");
    setError(null);
  }

  // Cmd/Ctrl+S saves, as in any editor; leaving with edits gets the browser prompt.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, stateText, saved, canSave, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);

  if (!loaded) {
    return (
      <div className="co">
        {error ? (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        ) : (
          <div className="co-skeleton" aria-busy="true">
            <div className="co-skeleton-cover" />
            <div className="co-skeleton-body">
              <div />
              <div />
            </div>
          </div>
        )}
      </div>
    );
  }

  const fallbackName = profile.legalName?.trim() || workspaceName;
  const descriptionPreview = (profile.description ?? "").trim();
  const addressLines = [
    profile.addressLine?.trim(),
    [profile.city?.trim(), pin].filter(Boolean).join(" "),
    stateText.trim() ? `${stateText.trim()}${selectedState ? ` (${selectedState.code})` : ""}` : "",
  ].filter(Boolean) as string[];
  const invoiceEmpty = !profile.legalName?.trim() && addressLines.length === 0 && !gstin;
  const invoiceMissing = CHECKLIST.filter((c) => ["legalName", "gstin", "addressLine", "billingState"].includes(c.key) && !(profile[c.key] ?? "").toString().trim()).length;
  const brandMissing = CHECKLIST.filter((c) => ["logoAssetId", "description"].includes(c.key) && !(profile[c.key] ?? "").toString().trim()).length;
  const brandDirty = (profile.description ?? null) !== (saved.description ?? null);
  const invoiceDirty = dirty && !brandDirty ? true : dirty && (["legalName", "gstin", "addressLine", "city", "pinCode", "billingState"] as (keyof Profile)[]).some((k) => (profile[k] ?? null) !== (saved[k] ?? null));
  const gstinTone = gstin === "" ? "none" : !gstinFormatOk ? "bad" : gstinMismatch ? "warn" : "ok";

  // Ring geometry: radius 30 on a 72 box, stroke 6.
  const R = 30;
  const C = 2 * Math.PI * R;

  return (
    <form className="co" onSubmit={save} noValidate>
      <div className="page-head co-head">
        <div>
          <h1>{t("copy.portal.settings.company.title")}</h1>
          <p className="muted">{t("copy.portal.settings.company.intro")}</p>
        </div>
      </div>

      {error && (
        <div className="notice notice-error co-notice" role="alert">
          {error}
        </div>
      )}

      {/* ---- identity ---------------------------------------------------- */}
      <section className="co-identity" aria-label="Your company">
        <div className="co-cover" aria-hidden="true">
          <span className="co-cover-glow a" />
          <span className="co-cover-glow b" />
          <span className="co-cover-mark">
            <NavIcon name="building" size={120} />
          </span>
        </div>

        <div className="co-identity-row">
          <div
            id="co-logo"
            tabIndex={-1}
            className={`co-logo-wrap${dragging ? " dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void uploadLogo(file);
            }}
          >
            {/* Always on white: that is the background candidates see it on, in both themes. */}
            <div className="co-logo-tile">
              {profile.logoAssetId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/${tenant}/assets/${profile.logoAssetId}`} alt={`${fallbackName} logo`} />
              ) : (
                <span className="co-logo-fallback">{fallbackName}</span>
              )}
              {uploading && (
                <span className="co-logo-busy">
                  <span className="co-spinner" />
                </span>
              )}
            </div>
            <button
              type="button"
              className="co-logo-edit"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label={profile.logoAssetId ? "Replace logo" : "Upload a logo"}
              title={profile.logoAssetId ? "Replace logo" : "Upload a logo"}
            >
              <NavIcon name="upload" size={14} />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/svg+xml,image/webp"
              hidden
              aria-label="Upload logo"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadLogo(file);
              }}
            />
          </div>

          <div className="co-identity-text">
            <div className="co-identity-name">
              <h2>{fallbackName || "Your company"}</h2>
              {profile.legalName?.trim() && profile.legalName.trim() !== workspaceName && <span className="co-ws">Workspace: {workspaceName}</span>}
            </div>
            <div className="co-identity-url">
              <NavIcon name="link" size={13} />
              <span title={careersUrl}>{careersUrl.replace(/^https?:\/\//, "")}</span>
              <button type="button" className="co-url-btn" onClick={async () => toast.show((await copyText(careersUrl)) ? "Link copied" : "Could not copy the link")} aria-label="Copy careers page link">
                <NavIcon name="copy" size={13} /> Copy
              </button>
              <a href={careersUrl} target="_blank" rel="noopener noreferrer" className="co-url-btn">
                <NavIcon name="external" size={13} /> Open
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            </div>
          </div>

          <div className="co-ring" role="img" aria-label={`Profile ${completeness}% complete`} data-level={completeness === 100 ? "done" : completeness >= 50 ? "mid" : "low"}>
            <svg viewBox="0 0 72 72" width="72" height="72">
              <circle className="co-ring-track" cx="36" cy="36" r={R} />
              <circle className="co-ring-fill" cx="36" cy="36" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - completeness / 100)} />
            </svg>
            <div className="co-ring-label">
              <b>{completeness}%</b>
            </div>
            <span className="co-ring-text">
              {done.length} of {CHECKLIST.length}
              <br />
              complete
            </span>
          </div>
        </div>

        <dl className="co-stats">
          <div>
            <dt>
              <NavIcon name="image" size={13} /> Logo
            </dt>
            <dd className={profile.logoAssetId ? "" : "muted"}>{profile.logoAssetId ? "Uploaded" : "Showing name"}</dd>
          </div>
          <div>
            <dt>
              <NavIcon name="receipt" size={13} /> GSTIN
            </dt>
            <dd className={gstinTone === "none" ? "muted" : gstinTone === "ok" ? "ok" : gstinTone === "warn" ? "warn" : "bad"}>
              {gstinTone === "none" ? "Not registered" : gstinTone === "ok" ? "Valid format" : gstinTone === "warn" ? "State mismatch" : "Check format"}
            </dd>
          </div>
          <div>
            <dt>
              <NavIcon name="globe" size={13} /> GST state
            </dt>
            <dd className={selectedState ? "" : "muted"}>{selectedState ? `${selectedState.name} (${selectedState.code})` : "Not set"}</dd>
          </div>
          <div>
            <dt>
              <NavIcon name="check" size={13} /> Invoices
            </dt>
            <dd className={invoiceMissing === 0 ? "ok" : "warn"}>{invoiceMissing === 0 ? "Ready to print" : `${invoiceMissing} ${invoiceMissing === 1 ? "detail" : "details"} missing`}</dd>
          </div>
        </dl>
      </section>

      {/* ---- body: nav + panel ------------------------------------------- */}
      <div className="co-body">
        <div className="co-side">
          <nav className="co-nav" aria-label="Company profile sections">
            <button type="button" className="co-nav-item" aria-current={tab === "brand" ? "page" : undefined} onClick={() => switchTab("brand")}>
              <span className="co-nav-icon">
                <NavIcon name="image" size={17} />
              </span>
              <span className="co-nav-text">
                <span className="co-nav-label">
                  Brand
                  {brandDirty && <span className="co-dot" title="Unsaved changes" />}
                </span>
                <span className="co-nav-sub">Logo and description</span>
              </span>
              {brandMissing > 0 && <span className="co-nav-count">{brandMissing}</span>}
            </button>
            <button type="button" className="co-nav-item" aria-current={tab === "invoice" ? "page" : undefined} onClick={() => switchTab("invoice")}>
              <span className="co-nav-icon">
                <NavIcon name="receipt" size={17} />
              </span>
              <span className="co-nav-text">
                <span className="co-nav-label">
                  Invoice details
                  {invoiceDirty && <span className="co-dot" title="Unsaved changes" />}
                </span>
                <span className="co-nav-sub">Legal name, GSTIN, address</span>
              </span>
              {invoiceMissing > 0 && <span className="co-nav-count">{invoiceMissing}</span>}
            </button>
          </nav>

          <section className="co-checklist" aria-labelledby="co-check-h">
            <header className="co-checklist-head">
              <h4 id="co-check-h">Setup checklist</h4>
              <span>
                {done.length}/{CHECKLIST.length}
              </span>
            </header>
            <ul>
              {CHECKLIST.map((c) => {
                const ok = (profile[c.key] ?? "").toString().trim() !== "";
                const target = c.key === "logoAssetId" || c.key === "description" ? "brand" : "invoice";
                return (
                  <li key={c.key}>
                    <button
                      type="button"
                      className={`co-check${ok ? " ok" : ""}`}
                      onClick={() => {
                        switchTab(target);
                        setTimeout(() => focusField(c.field), 60);
                      }}
                    >
                      <span className="co-check-mark">{ok ? <NavIcon name="check" size={12} /> : null}</span>
                      <span className="co-check-label">{c.label}</span>
                      {!ok && <span className="co-check-add">Add</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <p className="co-foot-note">
            <NavIcon name="subscription" size={14} />
            <span>
              {COMPANY_COPY.footerBefore}
              <Link href={`/${tenant}/settings/subscription`}>Subscription</Link>.
            </span>
          </p>
        </div>

        <div className="co-panel" key={tab}>
          {/* ---- Brand --------------------------------------------------- */}
          {tab === "brand" && (
            <div className="co-single">
              <section className="card co-card" aria-labelledby="co-brand-h">
                <header className="co-card-head">
                  <span className="co-icon">
                    <NavIcon name="image" size={17} />
                  </span>
                  <div>
                    <h3 id="co-brand-h">What candidates see</h3>
                    <p>Your logo and a short description, on your careers page and in every email to a candidate.</p>
                  </div>
                </header>

                <div className="co-logo-row">
                  <div className="co-logo-mini">
                    {profile.logoAssetId ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/${tenant}/assets/${profile.logoAssetId}`} alt="" />
                    ) : (
                      <span>{fallbackName}</span>
                    )}
                  </div>
                  <div className="co-logo-text">
                    <b>{profile.logoAssetId ? "Logo uploaded" : "No logo yet"}</b>
                    <p className="co-hint">{COMPANY_COPY.logoHelper}</p>
                    <div className="co-logo-actions">
                      <button type="button" className="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
                        <NavIcon name="upload" size={14} /> {profile.logoAssetId ? "Replace" : "Upload logo"}
                      </button>
                      {profile.logoAssetId && (
                        <button type="button" className="ghost sm" onClick={removeLogo} disabled={uploading}>
                          <NavIcon name="trash" size={14} /> Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="co-field">
                  <div className="co-field-row">
                    <label htmlFor="co-desc">Company description</label>
                    <span className={`co-count${descOk ? "" : " bad"}`} aria-live="polite">
                      {descLength} / {limits.description}
                    </span>
                  </div>
                  <textarea
                    id="co-desc"
                    rows={7}
                    aria-invalid={!descOk}
                    value={profile.description ?? ""}
                    placeholder={`Who ${workspaceName || "you"} are, what you build, and why someone should want to work with you.`}
                    onChange={(e) => set("description", e.target.value)}
                    aria-describedby="co-desc-help"
                  />
                  <p className={`co-hint${descOk ? "" : " bad"}`} id="co-desc-help">
                    {descOk ? COMPANY_COPY.descriptionHelper : `Keep it under ${limits.description} characters.`}
                  </p>
                </div>
              </section>

            </div>
          )}

          {/* ---- Invoice details ----------------------------------------- */}
          {tab === "invoice" && (
            <div className="co-split">
              <section className="card co-card" aria-labelledby="co-inv-h">
                <header className="co-card-head">
                  <span className="co-icon">
                    <NavIcon name="receipt" size={17} />
                  </span>
                  <div>
                    <h3 id="co-inv-h">Invoice details</h3>
                    <p>{COMPANY_COPY.invoiceSubline}</p>
                  </div>
                </header>

                <div className="co-field">
                  <label htmlFor="co-lname">Legal company name</label>
                  <div className="co-input-icon">
                    <NavIcon name="building" size={15} />
                    <input id="co-lname" type="text" value={profile.legalName ?? ""} maxLength={limits.legalName} onChange={(e) => set("legalName", e.target.value)} placeholder="Promonkey Technologies LLP" autoComplete="organization" />
                  </div>
                  <p className="co-hint">
                    The registered entity on invoices and contracts. What Pratibha says on calls is <Link href={`/${tenant}/settings/protocols`}>Hiring under</Link>, in Interview settings.
                  </p>
                </div>

                <div className="co-field">
                  <div className="co-field-row">
                    <label htmlFor="co-gstin">GSTIN</label>
                    {gstin !== "" && (
                      <span className={`co-flag ${gstinTone}`}>
                        <NavIcon name={gstinTone === "ok" ? "check" : "alert"} size={11} />
                        {gstinTone === "bad" ? `${gstin.length}/15` : gstinTone === "warn" ? "State mismatch" : "Valid format"}
                      </span>
                    )}
                  </div>
                  <div className="co-input-icon">
                    <NavIcon name="receipt" size={15} />
                    <input
                      id="co-gstin"
                      type="text"
                      className="mono"
                      value={profile.gstin ?? ""}
                      maxLength={15}
                      onChange={(e) => set("gstin", e.target.value.toUpperCase().replace(/\s/g, ""))}
                      placeholder="07AASFP3808P2ZF"
                      aria-describedby="co-gstin-help"
                      aria-invalid={!gstinFormatOk}
                      spellCheck={false}
                    />
                  </div>
                  <div id="co-gstin-help" aria-live="polite">
                    {gstin === "" ? (
                      <p className="co-hint">{COMPANY_COPY.gstinEmptyHelper}</p>
                    ) : !gstinFormatOk ? (
                      <p className="co-hint bad">{gstin.length < 15 ? `${gstin.length} of 15 characters. A GSTIN is 15 characters, like 07AASFP3808P2ZF.` : "That is not a valid GSTIN format. Check it against your registration certificate."}</p>
                    ) : gstinMismatch ? (
                      <div className="co-warning" role="alert">
                        <NavIcon name="alert" size={14} />
                        <span>{gstinMismatchWarning(gstin.slice(0, 2), gstinState!.name, selectedState!.name)}</span>
                      </div>
                    ) : gstinState && selectedState ? (
                      <p className="co-hint ok">{gstinValidLine(gstinState.name, gstinState.code)}</p>
                    ) : (
                      <p className="co-hint ok">Valid format{gstinState ? ` · ${gstinState.name} (${gstinState.code})` : ""}. Choose your state below to check it matches.</p>
                    )}
                  </div>
                </div>

                <div className="co-field">
                  <label htmlFor="co-addr">Registered address</label>
                  <div className="co-input-icon">
                    <NavIcon name="mapPin" size={15} />
                    <input id="co-addr" type="text" value={profile.addressLine ?? ""} maxLength={limits.addressLine} onChange={(e) => set("addressLine", e.target.value)} placeholder="Building, street and area" autoComplete="street-address" />
                  </div>
                </div>

                <div className="co-grid-3">
                  <div className="co-field">
                    <label htmlFor="co-city">City</label>
                    <input id="co-city" type="text" value={profile.city ?? ""} maxLength={limits.city} onChange={(e) => set("city", e.target.value)} autoComplete="address-level2" placeholder="Bengaluru" />
                  </div>
                  <div className="co-field">
                    <label htmlFor="co-pin">PIN code</label>
                    <input
                      id="co-pin"
                      type="text"
                      inputMode="numeric"
                      className="mono"
                      value={profile.pinCode ?? ""}
                      maxLength={6}
                      onChange={(e) => set("pinCode", e.target.value.replace(/\D/g, ""))}
                      aria-invalid={!pinOk}
                      aria-describedby="co-pin-help"
                      autoComplete="postal-code"
                      placeholder="560001"
                    />
                    {!pinOk && (
                      <p className="co-hint bad" id="co-pin-help">
                        A PIN code is six digits.
                      </p>
                    )}
                  </div>
                  <div className="co-field">
                    <label htmlFor="co-state">State</label>
                    <div className="co-input-icon">
                      <NavIcon name="globe" size={15} />
                      <input
                        id="co-state"
                        type="text"
                        list="co-states"
                        value={stateText}
                        onChange={(e) => {
                          const raw = e.target.value;
                          // Choosing "Delhi (07)" from the list stores the state's name.
                          const picked = states.find((s) => raw === `${s.name} (${s.code})`);
                          const text = picked ? picked.name : raw;
                          setStateText(text);
                          set("billingState", states.find((s) => s.name === text.trim())?.name ?? null);
                        }}
                        placeholder="Type to search"
                        aria-describedby="co-state-help"
                        aria-invalid={!stateOk}
                        autoComplete="off"
                      />
                    </div>
                    <datalist id="co-states">
                      {stateOptions.map((o) => (
                        <option key={o.value} value={o.label} />
                      ))}
                    </datalist>
                    <p className={`co-hint${stateOk ? "" : " bad"}`} id="co-state-help">
                      {stateOk ? COMPANY_COPY.stateHelper : "Choose a state or union territory from the list."}
                    </p>
                  </div>
                </div>
              </section>

              <aside className="co-preview" aria-labelledby="co-invoice-h">
                <header className="co-preview-head">
                  <h4 id="co-invoice-h">
                    <NavIcon name="receipt" size={14} /> On your invoices
                  </h4>
                  <span className="co-live">Live</span>
                </header>
                <div className="co-invoice-mock">
                  <div className="co-invoice-top">
                    <span className="co-invoice-brand">TAX INVOICE</span>
                    <span className="co-invoice-no">#PRT-0000</span>
                  </div>
                  <div className="co-invoice-eyebrow">Bill to</div>
                  {invoiceEmpty ? (
                    <p className="co-invoice-empty">Fill in the invoice details and they appear here as they will print.</p>
                  ) : (
                    <>
                      <div className="co-invoice-name">{profile.legalName?.trim() || <em>Legal name missing</em>}</div>
                      {addressLines.map((line, i) => (
                        <div key={i} className="co-invoice-line">
                          {line}
                        </div>
                      ))}
                      <div className={`co-invoice-gstin${gstin && !gstinFormatOk ? " bad" : ""}`}>GSTIN {gstin || <em>not registered</em>}</div>
                    </>
                  )}
                  <div className="co-invoice-rule" />
                  <div className="co-invoice-lines">
                    <span />
                    <span />
                  </div>
                  <div className={`co-invoice-tax${gstinMismatch ? " bad" : ""}`}>
                    <NavIcon name={gstinMismatch ? "alert" : "check"} size={12} />
                    {gstinMismatch ? "GSTIN and state disagree" : selectedState ? `Place of supply: ${selectedState.name} (${selectedState.code})` : "Choose a state to set the place of supply"}
                  </div>
                </div>
                <p className="co-hint">{COMPANY_COPY.stateHelper}</p>
              </aside>
            </div>
          )}
        </div>
      </div>

      {/* ---- save bar ------------------------------------------------------ */}
      <div className={`co-savebar${dirty ? " show" : ""}`} aria-live="polite">
        <span className="co-savebar-text">
          <span className="co-dot" />
          {dirty ? "Unsaved changes" : "All changes saved"}
          {dirty && !canSave && <span className="co-savebar-err"> · fix the fields marked in red</span>}
        </span>
        <span className="co-savebar-actions">
          <button type="button" className="sm" onClick={discard} disabled={!dirty || saving}>
            Discard
          </button>
          <button type="submit" className="primary" disabled={!dirty || !canSave} title={dirty ? "Save (⌘S)" : "No changes to save"}>
            {saving ? (
              <>
                <span className="co-spinner light" /> Saving…
              </>
            ) : (
              <>
                <NavIcon name="check" size={14} /> Save company profile
              </>
            )}
          </button>
        </span>
      </div>
      {toast.node}
    </form>
  );
}
