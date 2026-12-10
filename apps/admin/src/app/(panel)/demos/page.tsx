import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { num, shortDate } from "@/lib/format";

export const dynamic = "force-dynamic";

const COLS = "100px minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1fr) 150px 120px";

const STAGE: Record<string, { tone: string; label: string }> = {
  started: { tone: "neutral", label: "Role chosen, no CV" },
  cv_uploaded: { tone: "amber", label: "CV in, not called" },
  completed: { tone: "green", label: "Interviewed" },
  expired: { tone: "neutral", label: "Expired" },
};

const CALL: Record<string, string> = {
  dropped: "call dropped",
  declined_consent: "declined consent",
  no_show: "no answer",
  out_of_window: "outside hours",
  unknown_caller: "number not recognised",
};

/**
 * Every "Try a live demo" booking from the homepage: the visitor's details,
 * the role they tried, and how their interview went. These are leads; the
 * demo workspaces themselves are erased a day after they are made.
 */
export default async function DemosPage({ searchParams }: { searchParams: { q?: string } }) {
  await requireAdminPage();
  const q = searchParams.q?.trim() || undefined;
  const where = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" as const } },
          { email: { contains: q, mode: "insensitive" as const } },
          { phone: { contains: q } },
          { company: { contains: q, mode: "insensitive" as const } },
          { roleTitle: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const [rows, total, week, interviewed] = await Promise.all([
    db.demoBooking.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 }),
    db.demoBooking.count(),
    db.demoBooking.count({ where: { createdAt: { gte: weekAgo } } }),
    db.demoBooking.count({ where: { status: "completed" } }),
  ]);

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Demos</h1>
          <p className="page-sub">
            People who tried a live demo from the pratibha.tech homepage: Pratibha interviewed them on a role they chose.
            Each one is a lead.
          </p>
        </div>
      </div>

      <div className="grid-4">
        <div className="kpi"><div className="kpi-value sm">{num(total)}</div><div className="kpi-label">Demos booked</div></div>
        <div className="kpi"><div className="kpi-value sm">{num(week)}</div><div className="kpi-label">In the last 7 days</div></div>
        <div className="kpi"><div className="kpi-value sm">{num(interviewed)}</div><div className="kpi-label">Completed an interview</div></div>
        <div className="kpi">
          <div className="kpi-value sm">{total ? `${Math.round((interviewed / total) * 100)}%` : "—"}</div>
          <div className="kpi-label">Reached the interview</div>
        </div>
      </div>

      <form className="toolbar" action="/demos">
        <input type="search" name="q" defaultValue={q} placeholder="Search name, email, phone, company or role" aria-label="Search demos" className="input search" />
      </form>

      <div className="table">
        <div className="trow head" style={{ gridTemplateColumns: COLS }}>
          <div>Date</div><div>Who</div><div>Company</div><div>Role tried</div><div>Status</div><div>Interview</div>
        </div>
        {rows.length === 0 && (
          <div className="empty">
            <strong>{q ? "Nothing matches" : "No demos yet"}</strong>
            <span>{q ? "Try another search." : "They appear here as soon as someone starts the demo on the homepage."}</span>
          </div>
        )}
        {rows.map((d) => {
          const stage = STAGE[d.status] ?? STAGE.started;
          const callNote = d.status !== "completed" && d.callStatus ? CALL[d.callStatus] ?? d.callStatus.replace(/_/g, " ") : null;
          return (
            <div key={d.id} className="trow" style={{ gridTemplateColumns: COLS, fontSize: 13 }}>
              <div className="cell-muted">{shortDate(d.createdAt)}</div>
              <div style={{ minWidth: 0 }}>
                <Link href={`/demos/${d.id}`} className="cell-strong" style={{ textDecoration: "none" }}>{d.name}</Link>
                <div className="cell-sub">
                  <a href={`mailto:${d.email}`}>{d.email}</a> · <a href={`tel:${d.phone}`}>{d.phone}</a>
                </div>
              </div>
              <div>{d.company ?? <span className="cell-muted">—</span>}</div>
              <div>{d.roleTitle}</div>
              <div>
                <span className={`chip chip-${stage.tone}`}>{stage.label}</span>
                {callNote && <div className="cell-sub">Last call: {callNote}</div>}
              </div>
              <div>
                {d.score != null ? (
                  <>
                    <span style={{ fontWeight: 600 }}>{Math.round(d.score)}/100</span>
                    {d.recommendation && <div className="cell-sub">{d.recommendation.replace(/_/g, " ")}</div>}
                  </>
                ) : (
                  <span className="cell-muted">—</span>
                )}
              </div>
            </div>
          );
        })}
        <div className="tfoot">
          <span>
            Showing {num(rows.length)} of {num(total)}. Open a demo for its calls, transcripts and report. Demo workspaces are
            erased a day after they are made; these records, transcripts included, stay.
          </span>
        </div>
      </div>
    </>
  );
}
