"use client";

import { useEffect, useState } from "react";
import { NavIcon } from "@/components/NavIcons";
import { useCopy } from "@/lib/copy-client";

interface TeamMember {
  id: string;
  email: string;
  name?: string | null;
  role: string;
  /** Invited but has not signed in yet. */
  invitePending?: boolean;
}

const ROLE_ORDER = ["owner", "admin", "reviewer", "viewer"] as const;
const ROLE_LABEL: Record<string, string> = { owner: "Owner", admin: "Admin", reviewer: "Reviewer", viewer: "Viewer" };

const roleLabel = (role: string) => ROLE_LABEL[role] ?? role;

/** What happened to the WhatsApp copy of an invite, as a sentence to append. */
function whatsappNote(wa?: { status: string; error?: string }): string {
  if (!wa) return "";
  if (wa.status === "sent") return " Also sent on WhatsApp.";
  if (wa.status === "waiting_approval") return " WhatsApp: the invite message is waiting for Meta's approval (usually under a day); until then invites go by email only.";
  if (wa.status === "off") return ` WhatsApp not sent: ${wa.error ?? "switched off"}.`;
  return ` WhatsApp not sent: ${wa.error ?? "unknown error"}.`;
}
const roleRank = (role: string) => {
  const i = (ROLE_ORDER as readonly string[]).indexOf(role);
  return i === -1 ? ROLE_ORDER.length : i;
};

/** "AR" for Anita Rao, "H" for hr@…, "?" when there is nothing to go on. */
function initials(member: TeamMember) {
  const parts = (member.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return member.email.trim().charAt(0).toUpperCase() || "?";
}

export default function TeamPage({ params }: { params: { tenant: string } }) {
  const t = useCopy();
  const { tenant } = params;
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("viewer");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/${tenant}/team`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => setMembers(data.users ?? []))
      .catch(() => setError("Failed to load team"));
  }, [tenant]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/team`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role, phone: phone.trim() || null }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.message || "Failed to invite user");
      return;
    }
    const wa = whatsappNote(data.invite?.whatsapp);
    // The member is added either way; say plainly whether the email went.
    if (data.invite?.sent === false) {
      setError(`${email} was added, but the invitation email could not be sent: ${data.invite.error ?? "unknown error"}. Use "Send again" once email is working.${wa}`);
    } else {
      setMessage(`Invitation sent to ${email}. They set a password from the email and join with this role.${wa}`);
    }
    setEmail("");
    setPhone("");
    setRole("viewer");
    setMembers((prev) => [...prev, data.user ?? { id: email, email, role }]);
  }

  async function resend(member: TeamMember) {
    setResending(member.id);
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/${tenant}/team/${member.id}/invite`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setResending(null);
    if (!res.ok) {
      setError(data.message || "Could not send the invitation");
      return;
    }
    if (data.invite?.sent === false) {
      setError(`The invitation email to ${member.email} could not be sent: ${data.invite.error ?? "unknown error"}.${whatsappNote(data.invite?.whatsapp)}`);
      return;
    }
    setMessage(`Invitation sent again to ${member.email}.${whatsappNote(data.invite?.whatsapp)}`);
  }

  // Owners first, then admins, reviewers, viewers; the API order within a role.
  const sorted = members.map((m, i) => ({ m, i })).sort((a, b) => roleRank(a.m.role) - roleRank(b.m.role) || a.i - b.i).map((x) => x.m);
  const roleCounts = ROLE_ORDER.map((r) => ({ role: r, count: members.filter((m) => m.role === r).length })).filter((x) => x.count > 0);

  return (
    <div className="tm">
      <div className="tm-head">
        <h1>{t("copy.portal.settings.team.title")}</h1>
        <p>{t("copy.portal.settings.team.intro")}</p>
      </div>

      {error && (
        <div className="tm-notice is-error" role="alert">
          <NavIcon name="alert" size={16} />
          {error}
        </div>
      )}
      {message && (
        <div className="tm-notice is-ok" role="status">
          <NavIcon name="check" size={16} />
          {message}
        </div>
      )}

      <section className="tm-hero" aria-labelledby="tm-members-h">
        <div className="tm-main">
          <div className="tm-main-head">
            <div className="tm-count">
              <b>{members.length}</b>
              <div className="tm-count-text">
                <h2 id="tm-members-h">{members.length === 1 ? "Member" : "Members"}</h2>
                <span>in this workspace</span>
              </div>
            </div>
            {roleCounts.length > 0 && (
              <ul className="tm-roles" aria-label="Roles">
                {roleCounts.map((x) => (
                  <li key={x.role} data-role={x.role}>
                    <i aria-hidden />
                    {x.count} {roleLabel(x.role)}
                    {x.count !== 1 && "s"}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {members.length === 0 ? (
            <div className="tm-empty">
              <span className="tm-empty-ico" aria-hidden>
                <NavIcon name="team" size={20} />
              </span>
              <p>No team members yet.</p>
            </div>
          ) : (
            <ul className="tm-list" role="list">
              {sorted.map((member) => (
                <li key={member.id} className="tm-row">
                  <span className="tm-ava" data-role={member.role} aria-hidden>
                    {initials(member)}
                  </span>
                  <div className="tm-row-text">
                    {member.name && <b>{member.name}</b>}
                    <span>{member.email}</span>
                    {member.invitePending && (
                      <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        Invited · not joined yet ·{" "}
                        <button
                          type="button"
                          className="link-button"
                          style={{ background: "none", border: 0, padding: 0, color: "var(--accent)", fontWeight: 600, cursor: "pointer", fontSize: 12 }}
                          disabled={resending === member.id}
                          onClick={() => resend(member)}
                        >
                          {resending === member.id ? "Sending…" : "Send again"}
                        </button>
                      </span>
                    )}
                  </div>
                  <span className="tm-pill" data-role={member.role}>
                    <i aria-hidden />
                    {roleLabel(member.role)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside className="tm-invite" aria-labelledby="tm-invite-h">
          <span className="tm-eyebrow" id="tm-invite-h">Invite a teammate</span>
          <form onSubmit={handleSubmit} className="tm-form">
            <div className="tm-field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder="teammate@company.com"
              />
            </div>
            <div className="tm-field">
              <label htmlFor="invite-phone">WhatsApp number <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>(optional)</span></label>
              <input
                id="invite-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="98765 43210"
                autoComplete="off"
              />
            </div>
            <div className="tm-field">
              <label htmlFor="role">Role</label>
              <span className="tm-select">
                <select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="admin">Admin</option>
                  <option value="reviewer">Reviewer</option>
                  <option value="viewer">Viewer</option>
                </select>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </div>
            <button type="submit" disabled={loading} className="tm-btn">
              {loading ? (
                <svg className="tm-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4Z" />
                </svg>
              ) : (
                <NavIcon name="userPlus" size={16} />
              )}
              {loading ? "Inviting..." : "Invite"}
            </button>
          </form>
          <p className="tm-invite-note">They get an email (and a WhatsApp message, if you add their number) to set a password, and arrive in this workspace with this role.</p>
          <ul className="tm-role-guide" aria-label="What each role can do">
            <li data-role="admin">
              <i aria-hidden />
              <span><b>Admin</b> runs hiring, not team or billing</span>
            </li>
            <li data-role="reviewer">
              <i aria-hidden />
              <span><b>Reviewer</b> approves shortlists</span>
            </li>
            <li data-role="viewer">
              <i aria-hidden />
              <span><b>Viewer</b> reads, never changes</span>
            </li>
          </ul>
        </aside>
      </section>
    </div>
  );
}
