"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

interface ModelOption { id: string; label: string; note?: string }
interface Provider { id: string; label: string; models: ModelOption[]; keyPlaceholder: string; keysUrl: string; protocol: string }
interface Hint { set: boolean; last4?: string }
interface View {
  uses: { use: "call" | "analysis" | "portal"; label: string; hint: string; provider: string; model: string }[];
  keys: { providerId: string; saved: Hint; legacy: Hint | null }[];
  legacy: { providerLabel: string; url: string; key: Hint };
  providers: Provider[];
  tenants: {
    tenantId: string; name: string; slug: string; provider: string; model: string; enabled: boolean; keyLast4: string;
    lastTestAt: string | null; lastTestOk: boolean | null; lastTestMs: number | null; lastError: string | null; lastFailedAt: string | null; updatedAt: string;
  }[];
}
interface TestResult { ok: boolean; latencyMs: number; error?: string }

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-");

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message ?? j?.message ?? "Something went wrong");
  return j;
}

function TestLine({ test }: { test: TestResult | null }) {
  if (!test) return null;
  return (
    <div className={`notice ${test.ok ? "notice-ok" : "notice-error"}`} style={{ marginTop: 8 }}>
      {test.ok
        ? `Works. Answered with a tool call in ${secs(test.latencyMs)}${test.latencyMs > 4000 ? " - slow for live calls." : "."}`
        : `Failed: ${test.error}`}
    </div>
  );
}

function UseRow({ row, providers, legacyLabel, canEdit }: { row: View["uses"][number]; providers: Provider[]; legacyLabel: string; canEdit: boolean }) {
  const router = useRouter();
  const [provider, setProvider] = useState(row.provider);
  const [model, setModel] = useState(row.model);
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<TestResult | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const p = providers.find((x) => x.id === provider);
  const changed = provider !== row.provider || model !== row.model;

  async function run(kind: "test" | "save") {
    setBusy(kind); setMsg(null); setTest(null);
    try {
      if (kind === "test") {
        if (!provider) throw new Error("Pick a provider to test. The Integrations key is tested from Platform settings.");
        setTest((await post("/api/ai-models/test", { provider, model })).test);
      } else {
        const j = await post("/api/ai-models/use", { use: row.use, provider, model });
        setTest(j.test);
        setMsg({ ok: true, text: "Switched. The next call uses it." });
        router.refresh();
      }
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally { setBusy(""); }
  }

  return (
    <div className="card card-pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div>
        <div className="card-title-sm">{row.label}</div>
        <div className="hint">{row.hint}</div>
      </div>
      <div className="grid-2" style={{ gap: 10 }}>
        <label className="field">
          <span className="label">Provider</span>
          <select className="select" value={provider} disabled={!canEdit} onChange={(e) => {
            setProvider(e.target.value); setTest(null);
            const np = providers.find((x) => x.id === e.target.value);
            if (np && !np.models.some((m) => m.id === model)) setModel(np.models[0]?.id ?? "");
          }}>
            <option value="">As set under Integrations ({legacyLabel})</option>
            {providers.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="label">Model</span>
          <input className="input mono" list={`models-${row.use}`} value={model} disabled={!canEdit} onChange={(e) => { setModel(e.target.value); setTest(null); }} spellCheck={false} />
          <datalist id={`models-${row.use}`}>
            {(p?.models ?? providers.flatMap((x) => x.models)).map((m) => <option key={m.id} value={m.id}>{m.label}{m.note ? ` - ${m.note}` : ""}</option>)}
          </datalist>
        </label>
      </div>
      {p && (
        <div className="pills" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {p.models.map((m) => (
            <button key={m.id} type="button" className={`chip ${m.id === model ? "chip-indigo" : "chip-neutral"}`} style={{ cursor: "pointer", border: 0 }} disabled={!canEdit} onClick={() => { setModel(m.id); setTest(null); }} title={m.note}>
              {m.label}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn" type="button" disabled={!!busy || !provider || !model} onClick={() => run("test")}>{busy === "test" ? "Testing…" : "Test"}</button>
        <button className="btn btn-primary" type="button" disabled={!canEdit || !!busy || !changed || !model} onClick={() => run("save")}>
          {busy === "save" ? "Testing and switching…" : "Switch"}
        </button>
      </div>
      <TestLine test={test} />
      {msg && <div className={`notice ${msg.ok ? "notice-ok" : "notice-error"}`}>{msg.text}</div>}
    </div>
  );
}

function KeyRow({ provider, status, canKeys }: { provider: Provider; status: View["keys"][number]; canKeys: boolean }) {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [model, setModel] = useState(provider.models[0]?.id ?? "");
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<TestResult | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(kind: "test" | "save") {
    setBusy(kind); setMsg(null); setTest(null);
    try {
      if (kind === "test") setTest((await post("/api/ai-models/test", { provider: provider.id, model, apiKey: key || undefined })).test);
      else {
        await post("/api/settings", { set: { [`integrations.ai_key_${provider.id}`]: key.trim() } });
        setKey(""); setMsg({ ok: true, text: "Key saved (encrypted)." }); router.refresh();
      }
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(""); }
  }

  const state = status.saved.set
    ? <span className="chip chip-green">Saved ••••{status.saved.last4}</span>
    : status.legacy ? <span className="chip chip-amber" title="The key under Integrations (AI API key), from the server's .env">Integrations key ••••{status.legacy.last4}</span>
    : <span className="chip chip-neutral">No key</span>;

  return (
    <div className="trow" style={{ gridTemplateColumns: "170px 170px minmax(0, 1fr)", alignItems: "start", fontSize: 13 }}>
      <div>
        <div className="cell-strong">{provider.label}</div>
        <div className="cell-sub"><a href={provider.keysUrl} target="_blank" rel="noreferrer">Get a key</a></div>
      </div>
      <div>{state}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <input className="input" type="password" autoComplete="off" placeholder={provider.keyPlaceholder} value={key} onChange={(e) => setKey(e.target.value)} style={{ flex: "1 1 200px" }} disabled={!canKeys} />
          <select className="select mono" value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model to test with" style={{ width: 190 }}>
            {provider.models.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
          </select>
          <button className="btn" type="button" disabled={!!busy || (!key && !status.saved.set && !status.legacy)} onClick={() => run("test")}>{busy === "test" ? "Testing…" : "Test"}</button>
          <button className="btn btn-primary" type="button" disabled={!canKeys || !!busy || key.trim().length < 8} onClick={() => run("save")}>{busy === "save" ? "Saving…" : "Save key"}</button>
        </div>
        <TestLine test={test} />
        {msg && <div className={`notice ${msg.ok ? "notice-ok" : "notice-error"}`}>{msg.text}</div>}
      </div>
    </div>
  );
}

function TenantRow({ t, canEdit }: { t: View["tenants"][number]; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function off() {
    const reason = prompt(`Switch off ${t.name}'s own AI model? Pratibha's model takes over. Reason (for the activity log):`);
    if (reason === null) return;
    setBusy(true); setErr("");
    try { await post(`/api/ai-models/tenants/${t.tenantId}`, { enabled: false, reason }); router.refresh(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="trow" style={{ gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1.2fr) 110px minmax(0, 1.6fr) 110px", alignItems: "start", fontSize: 13 }}>
      <div><div className="cell-strong">{t.name}</div><div className="cell-sub">{t.slug}</div></div>
      <div><div>{t.provider}</div><div className="cell-sub mono">{t.model} · ••••{t.keyLast4}</div></div>
      <div>{t.enabled ? <span className="chip chip-green">On</span> : <span className="chip chip-neutral">Off</span>}</div>
      <div className="cell-muted">
        {t.lastTestAt && <div>Tested {when(t.lastTestAt)}: {t.lastTestOk ? `ok${t.lastTestMs ? `, ${secs(t.lastTestMs)}` : ""}` : "failed"}</div>}
        {t.lastFailedAt && <div style={{ color: "var(--danger, #b91c1c)" }}>Failed {when(t.lastFailedAt)}{t.lastError ? `: ${t.lastError}` : ""}</div>}
        {err && <div className="error-text">{err}</div>}
      </div>
      <div>{t.enabled && <button className="btn btn-danger" type="button" disabled={!canEdit || busy} onClick={off}>{busy ? "…" : "Switch off"}</button>}</div>
    </div>
  );
}

export function AiModelsEditor({ view, canEdit, canKeys, refusal, keysRefusal }: { view: View; canEdit: boolean; canKeys: boolean; refusal: string; keysRefusal: string }) {
  const byId = useMemo(() => new Map(view.providers.map((p) => [p.id, p])), [view.providers]);
  const onCount = view.tenants.filter((t) => t.enabled).length;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {!canEdit && <div className="notice">{refusal}</div>}

      <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 className="card-title">Which model Pratibha uses</h2>
        <div className="grid-3" style={{ alignItems: "start" }}>
          {view.uses.map((u) => <UseRow key={u.use} row={u} providers={view.providers} legacyLabel={view.legacy.providerLabel} canEdit={canEdit} />)}
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 className="card-title">Provider keys</h2>
        <p className="hint" style={{ margin: 0 }}>
          One key per provider, stored encrypted. A provider must have a key here before a use can switch to it. {canKeys ? "" : keysRefusal}
        </p>
        <div className="table">
          <div className="trow head" style={{ gridTemplateColumns: "170px 170px minmax(0, 1fr)" }}><div>Provider</div><div>Key</div><div>Replace or test</div></div>
          {view.keys.map((k) => byId.get(k.providerId) && <KeyRow key={k.providerId} provider={byId.get(k.providerId)!} status={k} canKeys={canKeys} />)}
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 className="card-title">Workspaces using their own model ({onCount} on)</h2>
        <div className="table">
          <div className="trow head" style={{ gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1.2fr) 110px minmax(0, 1.6fr) 110px" }}>
            <div>Workspace</div><div>Model</div><div>Status</div><div>Health</div><div></div>
          </div>
          {view.tenants.length === 0 && (
            <div className="empty"><strong>None yet</strong><span>A workspace adds its own key under Settings, AI model in the portal.</span></div>
          )}
          {view.tenants.map((t) => <TenantRow key={t.tenantId} t={t} canEdit={canEdit} />)}
        </div>
      </section>
    </div>
  );
}
