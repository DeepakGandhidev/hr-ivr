import { requireAdminPage } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { num, when } from "@/lib/format";
import { EnquiryStatus } from "./EnquiryStatus";

export const dynamic = "force-dynamic";

const COLS = "130px minmax(0, 1.1fr) minmax(0, 1.6fr) 130px";

/**
 * Messages from the pratibha.tech contact form. Each one is also emailed to
 * the team inbox as it arrives; this list keeps them even when that fails.
 */
export default async function EnquiriesPage({ searchParams }: { searchParams: { q?: string; status?: string } }) {
  await requireAdminPage();
  const q = searchParams.q?.trim() || undefined;
  const status = ["new", "replied", "closed"].includes(searchParams.status ?? "") ? searchParams.status : undefined;
  const where = {
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
            { company: { contains: q, mode: "insensitive" as const } },
            { message: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const [rows, total, open, week, unsent] = await Promise.all([
    db.enquiry.findMany({ where, orderBy: { createdAt: "desc" }, take: 300 }),
    db.enquiry.count(),
    db.enquiry.count({ where: { status: "new" } }),
    db.enquiry.count({ where: { createdAt: { gte: weekAgo } } }),
    db.enquiry.count({ where: { notified: false } }),
  ]);

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1 className="page-title">Enquiries</h1>
          <p className="page-sub">Messages from the contact form on pratibha.tech. Reply by email, then mark them replied.</p>
        </div>
      </div>

      <div className="grid-4">
        <div className="kpi"><div className="kpi-value sm">{num(open)}</div><div className="kpi-label">Waiting for a reply</div></div>
        <div className="kpi"><div className="kpi-value sm">{num(week)}</div><div className="kpi-label">In the last 7 days</div></div>
        <div className="kpi"><div className="kpi-value sm">{num(total)}</div><div className="kpi-label">All enquiries</div></div>
        <div className="kpi">
          <div className="kpi-value sm">{num(unsent)}</div>
          <div className="kpi-label">Not emailed to the team inbox</div>
        </div>
      </div>

      <form className="toolbar" action="/enquiries">
        <input type="search" name="q" defaultValue={q} placeholder="Search name, email, company or message" aria-label="Search enquiries" className="input search" />
        <select name="status" defaultValue={status ?? ""} className="select" aria-label="Status" style={{ width: 150 }}>
          <option value="">All</option>
          <option value="new">New</option>
          <option value="replied">Replied</option>
          <option value="closed">Closed</option>
        </select>
        <button className="btn" type="submit">Filter</button>
      </form>

      <div className="table">
        <div className="trow head" style={{ gridTemplateColumns: COLS }}>
          <div>Received</div><div>Who</div><div>What they want</div><div>Status</div>
        </div>
        {rows.length === 0 && (
          <div className="empty">
            <strong>{q || status ? "Nothing matches" : "No enquiries yet"}</strong>
            <span>{q || status ? "Try another search." : "They appear here as soon as someone sends the contact form."}</span>
          </div>
        )}
        {rows.map((e) => {
          const reply = `mailto:${e.email}?subject=${encodeURIComponent(`Re: your enquiry to Pratibha`)}`;
          return (
            <div key={e.id} className="trow" style={{ gridTemplateColumns: COLS, fontSize: 13, alignItems: "start" }}>
              <div className="cell-muted">
                {when(e.createdAt)}
                {!e.notified && <div className="cell-sub" title="The copy to the team inbox did not go out">not emailed</div>}
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="cell-strong">{e.name}</div>
                <div className="cell-sub"><a href={reply}>{e.email}</a></div>
                <div className="cell-sub">{e.company}</div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div>
                  <span className="chip chip-indigo">{e.intent}</span>{" "}
                  <span className="cell-muted">· {e.hiresPerYear} hires a year</span>
                </div>
                {e.message && <div style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{e.message}</div>}
              </div>
              <div><EnquiryStatus id={e.id} status={e.status} /></div>
            </div>
          );
        })}
        <div className="tfoot"><span>Showing {num(rows.length)} of {num(total)}.</span></div>
      </div>
    </>
  );
}
