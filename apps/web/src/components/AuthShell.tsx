import type { ReactNode } from "react";
import ThemeToggle from "@/components/ThemeToggle";
import { NavIcon, type NavIconName } from "@/components/NavIcons";

/**
 * The frame around the signed-out screens (log in, sign up, forgot password):
 * a navy brand panel that says what Pratibha does, and the screen's own form
 * in a card beside it. Presentational only; each screen keeps its own state,
 * handlers and wording.
 */

const STEPS: Array<{ icon: NavIconName; title: string; body: string }> = [
  { icon: "sparkles", title: "Every CV screened", body: "Each application is scored against the job's must-haves." },
  { icon: "listChecks", title: "You approve the shortlist", body: "Nobody is contacted until you say so." },
  { icon: "calls", title: "Interviews by phone", body: "Approved candidates call Pratibha, and you get a report." },
];

export default function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="au">
      {/* No sidebar on the auth screens, so the toggle floats. */}
      <ThemeToggle floating />

      <aside className="au-panel" aria-label="About Pratibha">
        <div className="au-brand">
          <span className="au-mark" aria-hidden="true">
            P
          </span>
          <span className="au-brand-text">
            <b>Pratibha</b>
            <small>AI hiring agent</small>
          </span>
        </div>

        <div className="au-pitch">
          <p className="au-pitch-title">
            Hiring, from the first CV to the <em>phone interview</em>.
          </p>
          <ol className="au-steps">
            {STEPS.map((s) => (
              <li key={s.title} className="au-step">
                <span className="au-step-ico" aria-hidden="true">
                  <NavIcon name={s.icon} size={17} />
                </span>
                <span className="au-step-text">
                  <b>{s.title}</b>
                  <span>{s.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </aside>

      <section className="au-main">
        <div className="au-card">{children}</div>
      </section>
    </main>
  );
}
