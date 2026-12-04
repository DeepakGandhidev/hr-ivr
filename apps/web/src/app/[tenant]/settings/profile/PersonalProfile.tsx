"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NavIcon, type NavIconName } from "@/components/NavIcons";
import { useToast } from "@/components/Toast";
import { useCopy } from "@/lib/copy-client";

interface Me {
  id: string;
  name: string | null;
  email: string;
  role: string;
  timezone: string | null;
  photoAssetId: string | null;
  notificationPrefs: Record<string, boolean> | null;
  phoneE164: string | null;
  whatsappOptIn: boolean;
  createdAt?: string | null;
}

interface NotificationType {
  key: string;
  label: string;
  description: string;
}

interface SessionRow {
  id: string;
  current: boolean;
  device: string;
  place: string | null;
  ip: string | null;
  createdAt: string | null;
  lastSeenAt: string | null;
}

type Tab = "profile" | "notifications" | "security" | "devices";

const TABS: { id: Tab; label: string; icon: NavIconName }[] = [
  { id: "profile", label: "Profile", icon: "profile" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "security", label: "Security", icon: "shield" },
  { id: "devices", label: "Devices", icon: "laptop" },
];

const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", reviewer: "Reviewer", viewer: "Viewer" };

/** "GD" for Gaurav Dhingra, "HR" for hr@promonkey.tech. */
function initials(name: string | null, email: string) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return email.slice(0, 2).toUpperCase();
}

/** "Today, 2:54 pm" or "24 Sep, 1:36 am", in the person's own timezone. */
function seen(value: string | null, timeZone: string | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  const part = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...opts }).format(d);
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  const time = part({ hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s?([ap])\.?m\.?/i, " $1m").toLowerCase();
  if (day(d) === day(new Date())) return `Today, ${time}`;
  const date = part({ day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }).replace("Sept", "Sep");
  return `${date}, ${time}`;
}

/** "Sep 2026", for the joined chip. */
function monthYear(value: string | null | undefined) {
  if (!value) return null;
  return new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" }).format(new Date(value));
}

/** A phone if the description says so; everything else is drawn as a laptop. */
function deviceIcon(device: string): NavIconName {
  return /iphone|android|phone|mobile|ipad|tablet/i.test(device) ? "smartphone" : "laptop";
}

/**
 * 0–4. Length does most of the work; variety adds a point. Only a hint, and
 * never a gate: the server's minimum length is the one rule that is enforced.
 */
function passwordScore(pw: string): number {
  if (!pw) return 0;
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (pw.length >= 16) score = Math.min(4, score + 1);
  return Math.min(4, score);
}
const SCORE_LABEL = ["", "Weak", "Fair", "Good", "Strong"];

/** What the page (a server component) reads from platform settings. */
export interface PersonalProfileSettings {
  supportEmail: string;
  passwordMinLength: number;
  twoFactor: boolean;
}

/**
 * My profile. The person's own account: who they are, which alerts they get,
 * how they sign in, and where they are signed in. Company details live in
 * Company profile.
 *
 * A header card shows the account at a glance, and four tabs hold the detail,
 * so the device list (which can run long) no longer pushes the password form
 * below the fold. The tab is kept in the URL hash, so a link to
 * `#security` lands on the password form.
 */
export default function PersonalProfile({ tenant, settings }: { tenant: string; settings: PersonalProfileSettings }) {
  const t = useCopy();
  const { supportEmail, passwordMinLength, twoFactor } = settings;
  const router = useRouter();
  const toast = useToast(3200);
  const uid = useId();

  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>("profile");
  const [name, setName] = useState("");
  const [tzText, setTzText] = useState("");
  const [phone, setPhone] = useState("");
  const [timezones, setTimezones] = useState<string[]>([]);
  const [types, setTypes] = useState<NotificationType[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  // Tab from the hash on load, and kept there as it changes.
  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "") as Tab;
    if (TABS.some((x) => x.id === fromHash)) setTab(fromHash);
  }, []);
  function switchTab(next: Tab) {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
  }

  const loadSessions = useCallback(async () => {
    const r = await fetch(`/api/${tenant}/profile/sessions`, { cache: "no-store" });
    if (r.ok) setSessions((await r.json().catch(() => ({}))).sessions ?? []);
  }, [tenant]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/${tenant}/profile`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Could not load your profile");
      return;
    }
    setMe(data.user);
    setName(data.user.name ?? "");
    setTzText((data.user.timezone ?? "").replace(/_/g, " "));
    setPhone(data.user.phoneE164 ?? "");
    setTimezones(data.timezones ?? []);
    setTypes(data.notificationTypes ?? []);
    const e = await fetch(`/api/${tenant}/profile/email`, { cache: "no-store" });
    if (e.ok) setPendingEmail((await e.json().catch(() => ({}))).pendingEmail ?? null);
    await loadSessions();
  }, [tenant, loadSessions]);

  useEffect(() => {
    void load();
  }, [load]);

  async function patch(body: Record<string, unknown>, note: string): Promise<boolean> {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not save");
        return false;
      }
      setMe((prev) => ({ ...(prev as Me), ...data.user }));
      toast.show(note);
      return true;
    } finally {
      setSaving(false);
    }
  }

  // ---- profile tab: name + timezone, saved together ------------------------
  const resolvedTz = useMemo(() => {
    const txt = tzText.trim();
    if (!txt) return null;
    return timezones.find((z) => z.toLowerCase() === txt.toLowerCase() || z.replace(/_/g, " ").toLowerCase() === txt.toLowerCase()) ?? undefined;
  }, [tzText, timezones]);
  const nameDirty = !!me && (name.trim() || null) !== (me.name ?? null);
  const tzDirty = !!me && resolvedTz !== undefined && (resolvedTz ?? null) !== (me.timezone ?? null);
  const profileDirty = nameDirty || tzDirty;

  async function saveProfile() {
    if (!me) return;
    if (tzText.trim() && resolvedTz === undefined) {
      setError("Choose a timezone from the list.");
      return;
    }
    const body: Record<string, unknown> = {};
    if (nameDirty) body.name = name.trim() || null;
    if (tzDirty) body.timezone = resolvedTz ?? null;
    // The name shows in the sidebar and on everything they author; refresh
    // the server-rendered parts so it changes there too.
    if (await patch(body, "Profile saved.")) router.refresh();
  }
  function discardProfile() {
    if (!me) return;
    setName(me.name ?? "");
    setTzText((me.timezone ?? "").replace(/_/g, " "));
  }

  // ---- photo ------------------------------------------------------------------
  async function uploadPhoto(file: File) {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", "user_photo");
      const res = await fetch(`/api/${tenant}/assets`, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not upload that photo");
        return;
      }
      if (await patch({ photoAssetId: data.asset.id }, "Photo updated.")) router.refresh();
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  // ---- notifications + whatsapp ------------------------------------------------
  const phoneDirty = !!me && (phone.trim() || null) !== (me.phoneE164 ?? null);
  async function savePhone() {
    if (!me || !phoneDirty) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/${tenant}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim() || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not save your number");
        return;
      }
      setMe((prev) => ({ ...(prev as Me), ...data.user }));
      // Shown as stored (+91…), so the person sees the number alerts go to.
      setPhone(data.user.phoneE164 ?? "");
      toast.show(data.user.phoneE164 ? "Mobile number saved." : "Mobile number removed.");
    } finally {
      setSaving(false);
    }
  }

  // ---- security ----------------------------------------------------------------
  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwBusy(true);
    setPwError(null);
    try {
      const res = await fetch(`/api/${tenant}/profile/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPwError(data.message || "Could not change your password");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      toast.show(
        data.otherSessionsEnded
          ? "Password changed. Every other device has been signed out."
          : "Password changed, but other devices could not be signed out. Use Sign out everywhere else."
      );
      await loadSessions();
    } finally {
      setPwBusy(false);
    }
  }

  async function changeEmail(e: React.FormEvent) {
    e.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    try {
      const res = await fetch(`/api/${tenant}/profile/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: newEmail, currentPassword: emailPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEmailError(data.message || "Could not change your email");
        return;
      }
      setPendingEmail(data.pendingEmail ?? newEmail);
      setNewEmail("");
      setEmailPassword("");
      toast.show(`Confirmation sent to ${data.pendingEmail ?? newEmail}.`);
    } finally {
      setEmailBusy(false);
    }
  }

  async function pendingAction(method: "PUT" | "DELETE") {
    setEmailBusy(true);
    setEmailError(null);
    try {
      const res = await fetch(`/api/${tenant}/profile/email`, { method });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEmailError(data.message || "That did not work");
        return;
      }
      if (method === "DELETE") {
        setPendingEmail(null);
        toast.show("Email change cancelled. You still sign in with your current address.");
      } else {
        toast.show(`Confirmation sent again to ${data.pendingEmail}.`);
      }
    } finally {
      setEmailBusy(false);
    }
  }

  // ---- devices ------------------------------------------------------------------
  async function signOut(id?: string, device?: string) {
    setError(null);
    const res = await fetch(`/api/${tenant}/profile/sessions${id ? `?id=${encodeURIComponent(id)}` : ""}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.message || "Could not sign that out");
      return;
    }
    toast.show(id ? `Signed out ${device ?? "that device"}.` : "Signed out everywhere else.");
    await loadSessions();
  }

  // ---- render --------------------------------------------------------------------
  if (!me) {
    return (
      <div className="pf">
        {error ? (
          <div className="notice notice-error" role="alert">
            {error}
          </div>
        ) : (
          <div className="pf-skeleton" aria-busy="true">
            <div className="pf-skeleton-cover" />
            <div className="pf-skeleton-body">
              <div className="pf-skeleton-nav" />
              <div className="pf-skeleton-card" />
            </div>
          </div>
        )}
      </div>
    );
  }

  const prefs = me.notificationPrefs ?? {};
  const tz = me.timezone ?? undefined;
  const others = sessions.filter((s) => !s.current).length;
  const current = sessions.find((s) => s.current) ?? null;
  const joined = monthYear(me.createdAt);
  const score = passwordScore(newPassword);
  const alertsOn = types.filter((x) => prefs[x.key] !== false).length;
  const displayName = me.name?.trim() || "Add your name";
  const NAV: { id: Tab; label: string; sub: string; icon: NavIconName; count?: number; dot?: boolean }[] = [
    { id: "profile", label: "Profile", sub: "Name, photo and timezone", icon: "profile", dot: profileDirty },
    { id: "notifications", label: "Notifications", sub: "Email and WhatsApp alerts", icon: "bell" },
    { id: "security", label: "Security", sub: "Password and sign-in email", icon: "shield", dot: !!pendingEmail },
    { id: "devices", label: "Devices", sub: "Where you are signed in", icon: "laptop", count: sessions.length || undefined },
  ];

  return (
    <div className="pf">
      <div className="page-head pf-head">
        <div>
          <h1>{t("copy.portal.settings.profile.title")}</h1>
          <p className="muted">
            {t("copy.portal.settings.profile.intro")} <a href={`/${tenant}/settings/company`}>{t("copy.portal.settings.profile.company_link")}</a>.
          </p>
        </div>
      </div>

      {error && (
        <div className="notice notice-error pf-notice" role="alert">
          {error}
        </div>
      )}

      {/* ---- identity ---------------------------------------------------- */}
      <section className="pf-identity" aria-label="Your account">
        <div className="pf-cover" aria-hidden="true">
          <span className="pf-cover-glow a" />
          <span className="pf-cover-glow b" />
          <span className="pf-cover-mark">
            <NavIcon name="profile" size={120} />
          </span>
        </div>

        <div className="pf-identity-row">
          <div
            className={`pf-avatar-wrap${dragging ? " dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void uploadPhoto(file);
            }}
          >
            <div className="pf-avatar">
              {me.photoAssetId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/${tenant}/assets/${me.photoAssetId}`} alt="Your photo" />
              ) : (
                <span aria-hidden="true">{initials(me.name, me.email)}</span>
              )}
            </div>
            <button
              type="button"
              className="pf-avatar-edit"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label={uploading ? "Uploading photo" : me.photoAssetId ? "Change photo" : "Upload a photo"}
              title={me.photoAssetId ? "Change photo" : "Upload a photo"}
            >
              {uploading ? <span className="pf-spinner" /> : <NavIcon name="upload" size={15} />}
            </button>
            <input
              ref={fileRef}
              id={`${uid}-file`}
              className="visually-hidden"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadPhoto(file);
              }}
            />
          </div>

          <div className="pf-identity-text">
            <div className="pf-identity-name">
              <h2 className={me.name?.trim() ? "" : "muted"}>{displayName}</h2>
              <span className={`pf-role pf-role-${me.role}`}>{ROLE_LABEL[me.role] ?? me.role}</span>
            </div>
            <div className="pf-identity-email">
              <NavIcon name="email" size={14} />
              <span>{me.email}</span>
              {pendingEmail && (
                <button type="button" className="pf-pill-warn" onClick={() => switchTab("security")}>
                  <NavIcon name="alert" size={12} /> change pending
                </button>
              )}
            </div>
          </div>

          <div className="pf-identity-actions">
            <button type="button" className="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              <NavIcon name="upload" size={14} /> {me.photoAssetId ? "Change photo" : "Upload photo"}
            </button>
            {me.photoAssetId && (
              <button type="button" className="ghost sm" onClick={() => patch({ photoAssetId: null }, "Photo removed.").then((ok) => ok && router.refresh())}>
                <NavIcon name="trash" size={14} /> Remove
              </button>
            )}
          </div>
        </div>

        <dl className="pf-stats">
          <div>
            <dt>
              <NavIcon name="globe" size={13} /> Timezone
            </dt>
            <dd className={me.timezone ? "" : "muted"}>{me.timezone ? me.timezone.replace(/_/g, " ").replace(/^.*\//, "") : "Not set"}</dd>
          </div>
          <div>
            <dt>
              <NavIcon name="calendar" size={13} /> Member since
            </dt>
            <dd>{joined ?? "—"}</dd>
          </div>
          <div>
            <dt>
              <NavIcon name="bell" size={13} /> Email alerts
            </dt>
            <dd>
              {alertsOn} of {types.length} on
            </dd>
          </div>
          <div>
            <dt>
              <NavIcon name="laptop" size={13} /> Devices
            </dt>
            <dd>
              {sessions.length} signed in
              {others > 0 && <span className="pf-stat-sub"> · {others} other</span>}
            </dd>
          </div>
        </dl>
      </section>

      {/* ---- body: nav + panel ------------------------------------------- */}
      <div className="pf-body">
        <nav className="pf-nav" aria-label="Profile sections">
          {NAV.map((x) => (
            <button key={x.id} type="button" className="pf-nav-item" aria-current={tab === x.id ? "page" : undefined} onClick={() => switchTab(x.id)}>
              <span className="pf-nav-icon">
                <NavIcon name={x.icon} size={17} />
              </span>
              <span className="pf-nav-text">
                <span className="pf-nav-label">
                  {x.label}
                  {x.dot && <span className="pf-dot" title="Needs attention" />}
                </span>
                <span className="pf-nav-sub">{x.sub}</span>
              </span>
              {x.count ? <span className="pf-nav-count">{x.count}</span> : null}
            </button>
          ))}
        </nav>

        <div className="pf-panel" key={tab}>
          {/* ---- profile --------------------------------------------------- */}
          {tab === "profile" && (
            <div className="pf-stack">
              <section className="card pf-card">
                <header className="pf-card-head">
                  <h3>About you</h3>
                  <p>Your name appears in the sidebar and on everything you do in this workspace.</p>
                </header>
                <div className="pf-fields pf-fields-2">
                  <div className="pf-field">
                    <label htmlFor={`${uid}-name`}>Full name</label>
                    <input id={`${uid}-name`} autoComplete="name" value={name} maxLength={120} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
                  </div>
                  <div className="pf-field">
                    <label htmlFor={`${uid}-tz`}>Timezone</label>
                    <div className="pf-input-icon">
                      <NavIcon name="globe" size={15} />
                      <input
                        id={`${uid}-tz`}
                        list={`${uid}-tzs`}
                        value={tzText}
                        placeholder="Search, for example Kolkata"
                        autoComplete="off"
                        aria-describedby={`${uid}-tz-h`}
                        aria-invalid={!!tzText.trim() && resolvedTz === undefined}
                        onChange={(e) => setTzText(e.target.value)}
                        onBlur={() => resolvedTz && setTzText(resolvedTz.replace(/_/g, " "))}
                      />
                    </div>
                    <datalist id={`${uid}-tzs`}>
                      {timezones.map((z) => (
                        <option key={z} value={z.replace(/_/g, " ")} />
                      ))}
                    </datalist>
                    <p id={`${uid}-tz-h`} className={`pf-hint${tzText.trim() && resolvedTz === undefined ? " pf-hint-error" : ""}`}>
                      {tzText.trim() && resolvedTz === undefined ? "Choose a timezone from the list." : "Only changes how dates and times are shown to you."}
                    </p>
                  </div>
                </div>
                <footer className={`pf-savebar${profileDirty ? " show" : ""}`} aria-live="polite">
                  <span className="pf-savebar-text">
                    <span className="pf-dot" /> Unsaved changes
                  </span>
                  <span className="pf-savebar-actions">
                    <button type="button" className="sm" onClick={discardProfile} disabled={saving}>
                      Discard
                    </button>
                    <button type="button" className="primary sm" onClick={saveProfile} disabled={saving || !profileDirty}>
                      {saving ? "Saving…" : "Save changes"}
                    </button>
                  </span>
                </footer>
              </section>

              <section className="pf-callout">
                <span className="pf-callout-icon">
                  <NavIcon name="lock" size={16} />
                </span>
                <p>
                  You sign in with <strong>{me.email}</strong>. Changing it needs your password and a confirmation from the new address, so it lives under{" "}
                  <button type="button" className="pf-link" onClick={() => switchTab("security")}>
                    Security
                  </button>
                  .
                </p>
              </section>
            </div>
          )}

          {/* ---- notifications --------------------------------------------- */}
          {tab === "notifications" && (
            <div className="pf-stack">
              <section className="card pf-card">
                <header className="pf-card-head pf-card-head-icon">
                  <span className="pf-head-icon">
                    <NavIcon name="email" size={17} />
                  </span>
                  <div>
                    <h3>Emails you receive</h3>
                    <p>Turning one off stops that email only. Password changes and security alerts are always sent.</p>
                  </div>
                  <span className="pf-head-aside">
                    {alertsOn} of {types.length} on
                  </span>
                </header>
                <ul className="pf-switch-list">
                  {types.map((type) => {
                    // Absent means on, so a notification added later reaches people.
                    const on = prefs[type.key] !== false;
                    return (
                      <li key={type.key}>
                        <Switch
                          id={`${uid}-n-${type.key}`}
                          checked={on}
                          disabled={saving}
                          label={type.label}
                          description={type.description}
                          onChange={(next) => patch({ notificationPrefs: { ...prefs, [type.key]: next } }, next ? `${type.label} emails on.` : `${type.label} emails off.`)}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="card pf-card">
                <header className="pf-card-head pf-card-head-icon">
                  <span className="pf-head-icon pf-head-icon-green">
                    <NavIcon name="message" size={17} />
                  </span>
                  <div>
                    <h3>WhatsApp alerts</h3>
                    <p>The same alerts, on WhatsApp. Reply STOP to any of them to stop them all.</p>
                  </div>
                  <span className={`pf-status ${me.whatsappOptIn ? "on" : ""}`}>
                    <i /> {me.whatsappOptIn ? "On" : "Off"}
                  </span>
                </header>
                <div className="pf-field">
                  <label htmlFor={`${uid}-phone`}>Mobile number</label>
                  <div className="pf-input-row">
                    <div className="pf-input-icon">
                      <NavIcon name="smartphone" size={15} />
                      <input
                        id={`${uid}-phone`}
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        placeholder="98765 43210"
                        value={phone}
                        maxLength={40}
                        aria-describedby={`${uid}-phone-h`}
                        onChange={(e) => setPhone(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && void savePhone()}
                      />
                    </div>
                    <button type="button" className="sm" onClick={savePhone} disabled={saving || !phoneDirty}>
                      {me.phoneE164 && !phone.trim() ? "Remove" : "Save number"}
                    </button>
                  </div>
                  <p id={`${uid}-phone-h`} className="pf-hint">
                    An Indian mobile, or any number with its country code.
                  </p>
                </div>
                <Switch
                  id={`${uid}-wa`}
                  checked={me.whatsappOptIn}
                  disabled={saving || !me.phoneE164}
                  label="Send me alerts on WhatsApp"
                  description={me.phoneE164 ? `Alerts go to ${me.phoneE164}.` : "Add and save your number first."}
                  onChange={(next) => patch({ whatsappOptIn: next }, next ? "WhatsApp alerts on." : "WhatsApp alerts off.")}
                />
              </section>
            </div>
          )}

          {/* ---- security -------------------------------------------------- */}
          {tab === "security" && (
            <div className="pf-stack">
              <section className="pf-overview">
                <div className="pf-overview-item">
                  <span className="pf-overview-icon ok">
                    <NavIcon name="lock" size={16} />
                  </span>
                  <span>
                    <b>Password</b>
                    <small>Set. Changing it signs out every other device.</small>
                  </span>
                </div>
                <div className="pf-overview-item">
                  <span className={`pf-overview-icon ${pendingEmail ? "warn" : "ok"}`}>
                    <NavIcon name={pendingEmail ? "alert" : "check"} size={16} />
                  </span>
                  <span>
                    <b>Sign-in email</b>
                    <small>{pendingEmail ? `Change to ${pendingEmail} awaiting confirmation.` : "Verified and active."}</small>
                  </span>
                </div>
                <button type="button" className="pf-overview-item pf-overview-link" onClick={() => switchTab("devices")}>
                  <span className={`pf-overview-icon ${others > 0 ? "info" : "ok"}`}>
                    <NavIcon name="laptop" size={16} />
                  </span>
                  <span>
                    <b>Devices</b>
                    <small>{others > 0 ? `${others} other ${others === 1 ? "device is" : "devices are"} signed in. Review them.` : "Only this device is signed in."}</small>
                  </span>
                </button>
              </section>

              <div className="pf-grid">
                <form onSubmit={changePassword} className="card pf-card">
                  <header className="pf-card-head pf-card-head-icon">
                    <span className="pf-head-icon">
                      <NavIcon name="lock" size={17} />
                    </span>
                    <div>
                      <h3>Change password</h3>
                      <p>Every other device is signed out. This one stays signed in.</p>
                    </div>
                  </header>
                  {/* Tells the browser whose password this is, so it offers to
                      update that saved login instead of filling these boxes. */}
                  <input type="text" name="username" autoComplete="username" value={me.email} readOnly hidden />
                  <div className="pf-field">
                    <label htmlFor={`${uid}-cur`}>Current password</label>
                    <input id={`${uid}-cur`} name="current-password" type={showPw ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
                  </div>
                  <div className="pf-field">
                    <label htmlFor={`${uid}-new`}>New password</label>
                    <div className="pf-input-row">
                      <input
                        id={`${uid}-new`}
                        name="new-password"
                        type={showPw ? "text" : "password"}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        minLength={passwordMinLength}
                        required
                        aria-describedby={`${uid}-new-h`}
                      />
                      <button type="button" className="ghost sm pf-iconbtn" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? "Hide passwords" : "Show passwords"} aria-pressed={showPw}>
                        <NavIcon name={showPw ? "eyeoff" : "eye"} size={15} />
                      </button>
                    </div>
                    <div className="pf-strength" aria-hidden="true" data-score={newPassword ? score : 0}>
                      <i />
                      <i />
                      <i />
                      <i />
                    </div>
                    <p id={`${uid}-new-h`} className="pf-hint">
                      {newPassword
                        ? newPassword.length < passwordMinLength
                          ? `${passwordMinLength - newPassword.length} more ${passwordMinLength - newPassword.length === 1 ? "character" : "characters"} needed.`
                          : `${SCORE_LABEL[score]}. Longer is stronger.`
                        : `At least ${passwordMinLength} characters. A short sentence works well.`}
                    </p>
                  </div>
                  {pwError && (
                    <p className="pf-error" role="alert">
                      {pwError}
                    </p>
                  )}
                  <footer className="pf-card-foot">
                    <button type="submit" className="primary" disabled={pwBusy || !currentPassword || newPassword.length < passwordMinLength}>
                      {pwBusy ? "Changing…" : "Change password"}
                    </button>
                  </footer>
                </form>

                <form onSubmit={changeEmail} className="card pf-card" autoComplete="off">
                  <header className="pf-card-head pf-card-head-icon">
                    <span className="pf-head-icon">
                      <NavIcon name="email" size={17} />
                    </span>
                    <div>
                      <h3>Change sign-in email</h3>
                      <p>The new address takes effect once you confirm it; until then the current one keeps working.</p>
                    </div>
                  </header>
                  {pendingEmail && (
                    <div className="pf-pending" role="status">
                      <NavIcon name="alert" size={15} />
                      <span>
                        Waiting for confirmation at <b>{pendingEmail}</b>
                      </span>
                      <span className="pf-pending-actions">
                        <button type="button" className="sm" disabled={emailBusy} onClick={() => pendingAction("PUT")}>
                          Resend
                        </button>
                        <button type="button" className="ghost sm" disabled={emailBusy} onClick={() => pendingAction("DELETE")}>
                          Cancel
                        </button>
                      </span>
                    </div>
                  )}
                  <input type="text" name="username" autoComplete="username" value={me.email} readOnly hidden />
                  <div className="pf-field">
                    <label htmlFor={`${uid}-ne`}>New email address</label>
                    <input id={`${uid}-ne`} name="new-email" type="email" autoComplete="off" placeholder="name@company.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required />
                  </div>
                  <div className="pf-field">
                    <label htmlFor={`${uid}-ep`}>Current password</label>
                    <input id={`${uid}-ep`} name="email-current-password" type="password" autoComplete="current-password" value={emailPassword} onChange={(e) => setEmailPassword(e.target.value)} required />
                  </div>
                  {emailError && (
                    <p className="pf-error" role="alert">
                      {emailError}
                    </p>
                  )}
                  <footer className="pf-card-foot">
                    <button type="submit" disabled={emailBusy || !newEmail || !emailPassword}>
                      {emailBusy ? "Sending…" : "Send confirmation"}
                    </button>
                  </footer>
                </form>
              </div>

              {twoFactor && (
                <section className="card pf-card">
                  <header className="pf-card-head pf-card-head-icon">
                    <span className="pf-head-icon">
                      <NavIcon name="shield" size={17} />
                    </span>
                    <div>
                      <h3>Two step verification</h3>
                      <p>Adds a one time code from an authenticator app when you sign in.</p>
                    </div>
                  </header>
                </section>
              )}

              <section className="pf-callout">
                <span className="pf-callout-icon">
                  <NavIcon name="download" size={16} />
                </span>
                <p>
                  Want a copy of your data, or to close your account? Write to <a href={`mailto:${supportEmail}?subject=Data%20request`}>{supportEmail}</a> with the subject <b>Data request</b>.
                </p>
              </section>
            </div>
          )}

          {/* ---- devices --------------------------------------------------- */}
          {tab === "devices" && (
            <div className="pf-stack">
              {current && (
                <section className="pf-device-hero">
                  <span className="pf-device-hero-icon">
                    <NavIcon name={deviceIcon(current.device)} size={22} />
                  </span>
                  <span className="pf-device-hero-text">
                    <span className="pf-device-hero-title">
                      {current.device}
                      <span className="pf-live">
                        <i /> This device
                      </span>
                    </span>
                    <span className="pf-session-meta">
                      {current.place && <span>{current.place}</span>}
                      {current.ip && <span className="pf-mono">{current.ip}</span>}
                      {current.createdAt && <span>Signed in {seen(current.createdAt, tz)}</span>}
                    </span>
                  </span>
                </section>
              )}

              <section className="card pf-card">
                <header className="pf-card-head pf-card-head-row">
                  <div>
                    <h3>{others === 0 ? "Other devices" : `${others} other ${others === 1 ? "device" : "devices"}`}</h3>
                    <p>
                      {sessions.length === 0
                        ? "No sessions found."
                        : others === 0
                          ? "Nothing else is signed in to your account."
                          : "If you see a device or place you do not recognise, sign it out and change your password."}
                    </p>
                  </div>
                  {others > 0 && (
                    <button type="button" className="sm" onClick={() => signOut()}>
                      <NavIcon name="logout" size={14} /> Sign out everywhere else
                    </button>
                  )}
                </header>

                {others > 0 ? (
                  <ul className="pf-sessions">
                    {sessions
                      .filter((s) => !s.current)
                      .map((s) => (
                        <li key={s.id} className="pf-session">
                          <span className="pf-session-icon">
                            <NavIcon name={deviceIcon(s.device)} size={18} />
                          </span>
                          <span className="pf-session-body">
                            <span className="pf-session-title">{s.device}</span>
                            <span className="pf-session-meta">
                              {s.place && <span>{s.place}</span>}
                              {s.ip && <span className="pf-mono">{s.ip}</span>}
                              <span>Last seen {seen(s.lastSeenAt, tz)}</span>
                            </span>
                          </span>
                          <button type="button" className="ghost sm pf-session-out" aria-label={`Sign out ${s.device}${s.place ? ` in ${s.place}` : ""}`} onClick={() => signOut(s.id, s.device)}>
                            <NavIcon name="logout" size={14} /> Sign out
                          </button>
                        </li>
                      ))}
                  </ul>
                ) : (
                  sessions.length > 0 && (
                    <div className="pf-empty">
                      <span className="pf-overview-icon ok">
                        <NavIcon name="check" size={16} />
                      </span>
                      Only this device is signed in.
                    </div>
                  )
                )}
                <p className="pf-attrib">
                  <a href="https://db-ip.com" target="_blank" rel="noreferrer">
                    IP Geolocation by DB-IP
                  </a>
                </p>
              </section>
            </div>
          )}
        </div>
      </div>

      {toast.node}
    </div>
  );
}

/** An on/off switch with its label and a line of explanation. */
function Switch({
  id,
  checked,
  disabled,
  label,
  description,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  description?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="pf-switch-row">
      <span className="pf-switch-text">
        <label htmlFor={id}>{label}</label>
        {description && <span className="pf-hint">{description}</span>}
      </span>
      <button id={id} type="button" role="switch" aria-checked={checked} className="pf-switch" disabled={disabled} onClick={() => onChange(!checked)}>
        <span className="pf-switch-knob" />
      </button>
    </div>
  );
}
