"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { NavIcon } from "@/components/NavIcons";

interface ModelOption { id: string; label: string; note?: string }
interface ProviderOption { id: string; label: string; models: ModelOption[]; keyPlaceholder: string; keysUrl: string }
interface AiConfig {
  provider: string;
  providerLabel: string;
  model: string;
  keyLast4: string;
  enabled: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMs: number | null;
  lastError: string | null;
  lastFailedAt: string | null;
}
interface TestResult { ok: boolean; latencyMs: number; error?: string }

const SLOW_MS = 4000;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "");

export default function AiModelPage() {
  const { tenant } = useParams<{ tenant: string }>();
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [platform, setPlatform] = useState<{ providerLabel: string; model: string } | null>(null);
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "save" | "off" | "remove">("");
  const [test, setTest] = useState<TestResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);

  const api = `/api/${tenant}/ai-model`;

  useEffect(() => {
    fetch(api)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? j?.message ?? "Could not load");
        setProviders(j.providers);
        setPlatform(j.platform);
        setConfig(j.config);
        const first = j.config?.provider ?? j.providers[0]?.id ?? "";
        setProvider(first);
        setModel(j.config?.model ?? j.providers.find((p: ProviderOption) => p.id === first)?.models[0]?.id ?? "");
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  }, [api]);

  const current = useMemo(() => providers.find((p) => p.id === provider), [providers, provider]);
  const keySaved = Boolean(config && config.provider === provider);

  function pickProvider(id: string) {
    setProvider(id);
    setTest(null);
    setApiKey("");
    const p = providers.find((x) => x.id === id);
    setModel(config?.provider === id ? config.model : p?.models[0]?.id ?? "");
  }

  async function call(kind: "test" | "save" | "off" | "remove") {
    setBusy(kind);
    setError("");
    setNotice("");
    if (kind !== "off") setTest(null);
    try {
      const res = await fetch(kind === "test" ? `${api}/test` : api, {
        method: kind === "test" ? "POST" : kind === "remove" ? "DELETE" : "PUT",
        headers: { "content-type": "application/json" },
        body: kind === "remove" ? undefined : JSON.stringify({ provider, model, apiKey: apiKey || undefined, enabled: kind === "save" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error?.message ?? j?.message ?? "Something went wrong");
      if ("config" in j) setConfig(j.config);
      if (j.test) setTest(j.test);
      if (kind === "save") {
        if (j.config?.enabled) { setNotice("Saved and switched on. Your next calls, reports and CV screenings use your model."); setApiKey(""); }
        else setError("Saved, but not switched on: the test failed. Fix the key or model and try again.");
      }
      if (kind === "off") { setNotice("Switched off. Pratibha's own model is back in use; your key is still saved."); setApiKey(""); }
      if (kind === "remove") {
        setNotice("Removed. Pratibha's own model is in use and your key has been deleted.");
        setApiKey("");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const inUse = config?.enabled;

  return (
    <div className="aim">
      <div className="aim-head">
        <h1>AI model</h1>
        <p>
          Pratibha runs on {platform ? `${platform.providerLabel} (${platform.model})` : "its own AI model"} unless you bring your own.
          With your own key, your AI provider bills you for the AI; your plan and interview minutes stay exactly the same.
        </p>
      </div>

      {error && <div className="aim-notice is-error" role="alert"><NavIcon name="alert" size={16} />{error}</div>}
      {notice && <div className="aim-notice is-ok" role="status"><NavIcon name="check" size={16} />{notice}</div>}

      <section className={`aim-status ${inUse ? "is-own" : ""}`}>
        <span className="aim-status-ico" aria-hidden><NavIcon name="zap" size={18} /></span>
        <div>
          <strong>{inUse ? `Using your own model: ${config!.providerLabel}, ${config!.model}` : "Using Pratibha's model"}</strong>
          <span>
            {inUse
              ? `Key ••••${config!.keyLast4}${config!.lastTestOk && config!.lastTestMs ? ` · last test answered in ${seconds(config!.lastTestMs)}` : ""}`
              : config ? `Your ${config.providerLabel} key (••••${config.keyLast4}) is saved but switched off.` : "Nothing to set up: this works out of the box."}
          </span>
        </div>
      </section>

      {config?.lastFailedAt && (
        <div className="aim-notice is-warn" role="status">
          <NavIcon name="alert" size={16} />
          <span>
            Your key failed on {when(config.lastFailedAt)}{config.lastError ? `: ${config.lastError}` : ""}. Pratibha&apos;s model took over, so nothing was lost.
          </span>
        </div>
      )}

      {loaded && providers.length > 0 && (
        <section className="aim-card" aria-labelledby="aim-form-h">
          <h2 id="aim-form-h">Bring your own AI</h2>
          <div className="aim-grid">
            <label className="aim-field">
              <span>Provider</span>
              <select value={provider} onChange={(e) => pickProvider(e.target.value)}>
                {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label className="aim-field">
              <span>Model</span>
              <input list="aim-models" value={model} onChange={(e) => { setModel(e.target.value); setTest(null); }} placeholder={current?.models[0]?.id} spellCheck={false} />
              <datalist id="aim-models">
                {current?.models.map((m) => <option key={m.id} value={m.id}>{m.label}{m.note ? ` - ${m.note}` : ""}</option>)}
              </datalist>
            </label>
          </div>
          {current && (
            <ul className="aim-models">
              {current.models.map((m) => (
                <li key={m.id}>
                  <button type="button" className={m.id === model ? "is-on" : ""} onClick={() => { setModel(m.id); setTest(null); }}>
                    {m.label}
                  </button>
                  {m.note && <span>{m.note}</span>}
                </li>
              ))}
            </ul>
          )}
          <label className="aim-field">
            <span>API key {current && <a href={current.keysUrl} target="_blank" rel="noreferrer">Get a {current.label} key</a>}</span>
            <input
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => { setApiKey(e.target.value); setTest(null); }}
              placeholder={keySaved ? `Saved key ••••${config!.keyLast4}. Leave empty to keep it.` : current?.keyPlaceholder}
            />
          </label>

          {test && (
            <div className={`aim-notice ${test.ok ? (test.latencyMs > SLOW_MS ? "is-warn" : "is-ok") : "is-error"}`} role="status">
              <NavIcon name={test.ok ? "check" : "alert"} size={16} />
              <span>
                {test.ok
                  ? test.latencyMs > SLOW_MS
                    ? `It works, but it took ${seconds(test.latencyMs)} to answer. That is slow for live calls: candidates would hear a pause after every answer. A faster model is better for calls.`
                    : `It works. The model answered in ${seconds(test.latencyMs)}.`
                  : `It did not work: ${test.error}`}
              </span>
            </div>
          )}

          <div className="aim-actions">
            <button type="button" className="aim-btn is-ghost" disabled={!!busy || !model || (!apiKey && !keySaved)} onClick={() => call("test")}>
              {busy === "test" ? "Testing…" : "Test"}
            </button>
            <button type="button" className="aim-btn" disabled={!!busy || !model || (!apiKey && !keySaved)} onClick={() => call("save")}>
              {busy === "save" ? "Testing and saving…" : inUse ? "Save changes" : "Save and switch on"}
            </button>
            {inUse && (
              <button type="button" className="aim-btn is-ghost" disabled={!!busy} onClick={() => call("off")}>
                {busy === "off" ? "Switching off…" : "Switch off"}
              </button>
            )}
            {config && (
              <button type="button" className="aim-btn is-danger" disabled={!!busy} onClick={() => { if (confirm("Delete your saved key and go back to Pratibha's model?")) call("remove"); }}>
                {busy === "remove" ? "Removing…" : "Remove key"}
              </button>
            )}
          </div>

          <ul className="aim-facts">
            <li>Your model is used for phone interviews, interview reports, CV screening and job descriptions.</li>
            <li>If your key stops working (wrong key, no credit, provider down), Pratibha switches to its own model straight away, so a candidate never hears a dead line. We email your owners and admins, at most once a day.</li>
            <li>Your key is stored encrypted and is never shown again; only its last four characters are.</li>
            <li>Fast models work best on calls. Use Test: under about 2 seconds is good.</li>
          </ul>
        </section>
      )}
    </div>
  );
}
