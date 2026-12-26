"use client";

/**
 * Client shell: fetches the sample once, owns the country and domain toggles and the colour
 * mode, and hands them to the canvas and the overlay. The canvas is loaded client-side only.
 */
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointsPayload } from "@/lib/points";
import Overlay from "./Overlay";
import type { ColorMode, HoverInfo } from "./PointCloud";

const PointCloud = dynamic(() => import("./PointCloud"), { ssr: false });

type Status = { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string; hint?: string };

const fmt = (n: number) => n.toLocaleString("en-US");

export default function Viewer() {
  const [data, setData] = useState<PointsPayload | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [enabled, setEnabled] = useState<ReadonlySet<string>>(new Set());
  const [domains, setDomains] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<ColorMode>("country");
  const [cinema, setCinema] = useState(false);
  const [booting, setBooting] = useState(true);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [hint, setHint] = useState(true);

  useEffect(() => {
    const ctl = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/points", { signal: ctl.signal });
        if (!res.headers.get("content-type")?.includes("application/json")) {
          throw new Error(`the server answered ${res.status} ${res.statusText} without a JSON body`);
        }
        const body = await res.json();
        if (!res.ok) throw Object.assign(new Error(body.error ?? res.statusText), { hint: body.hint });
        const payload = body as PointsPayload;
        setData(payload);
        setEnabled(new Set(payload.countries.map((c) => c.name)));
        setDomains(new Set(payload.domains.map((d) => d.id)));
        setStatus({ kind: "ready" });
      } catch (err) {
        if (ctl.signal.aborted) return;
        setStatus({ kind: "error", message: (err as Error).message, hint: (err as { hint?: string }).hint });
      }
    })();
    return () => ctl.abort();
  }, []);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = window.setTimeout(() => setBooting(false), reduce ? 0 : 4200);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "c" || e.key === "C") setCinema((v) => !v);
      if (e.key === "Escape") setCinema(false);
    };
    const dismiss = () => setHint(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", dismiss);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", dismiss);
    };
  }, []);

  const toggle = useCallback((name: string) => {
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);
  const setAll = useCallback(
    (on: boolean) => setEnabled(new Set(on && data ? data.countries.map((c) => c.name) : [])),
    [data],
  );
  const toggleDomain = useCallback((id: string) => {
    setDomains((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const setAllDomains = useCallback(
    (on: boolean) => setDomains(new Set(on && data ? data.domains.map((d) => d.id) : [])),
    [data],
  );

  // Per-point visibility, recomputed only when a toggle changes: the geometry stays put.
  // The domain filter applies only while colouring by domain, where its checkboxes are shown,
  // so what is on screen is always explained by the controls on screen.
  const visible = useMemo(() => {
    if (!data) return null;
    const on = data.countries.map((c) => enabled.has(c.name));
    const onDomain = data.domains.map((d) => mode !== "domain" || domains.has(d.id));
    const mask = new Uint8Array(data.sample);
    for (let i = 0; i < data.sample; i++) mask[i] = on[data.country[i]] && onDomain[data.domain[i]] ? 1 : 0;
    return mask;
  }, [data, enabled, domains, mode]);

  const onHover = useCallback((hit: HoverInfo | null) => setHover(hit), []);
  const skyRef = useRef<HTMLDivElement>(null);

  const tipStyle = hover
    ? {
        left: Math.min(hover.x, typeof window !== "undefined" ? window.innerWidth - 250 : hover.x),
        top: Math.min(hover.y, typeof window !== "undefined" ? window.innerHeight - 96 : hover.y),
        ["--c" as string]: mode === "domain" ? hover.domainColor : hover.countryColor,
      }
    : undefined;

  return (
    <div className={cinema ? "shell cinema" : "shell"}>
      <div className="stage">
        {data && visible && (
          <PointCloud data={data} visible={visible} mode={mode} onHover={onHover} skyRef={skyRef} />
        )}
      </div>
      <div className="sky-labels" ref={skyRef} />
      <div className="veil" />
      {status.kind === "loading" && (
        <div className="notice">
          <div className="loading-mark">
            <span />
            <p>Charting the corpus</p>
          </div>
        </div>
      )}
      {status.kind === "error" && (
        <div className="notice">
          <div className="err">
            <div>Could not load the point sample.</div>
            <p><code>{status.message}</code></p>
            {status.hint && <div style={{ color: "var(--muted)" }}>{status.hint}</div>}
          </div>
        </div>
      )}
      {data && status.kind === "ready" && (
        <div className="overture" aria-hidden>
          <div>
            <p className="kicker">Global law vector</p>
            <p className="big">{fmt(data.sample)}</p>
            <p className="line">
              provisions · {data.countries.length} {data.countries.length === 1 ? "country" : "countries"} · one embedding
            </p>
          </div>
        </div>
      )}
      {data && visible && (
        <Overlay
          data={data}
          visible={visible}
          enabled={enabled}
          domains={domains}
          mode={mode}
          booting={booting}
          onToggle={toggle}
          onAll={setAll}
          onToggleDomain={toggleDomain}
          onAllDomains={setAllDomains}
          onMode={setMode}
          onCinema={() => setCinema(true)}
        />
      )}
      {hint && status.kind === "ready" && (
        <p className="hint">drag to orbit · scroll to zoom · hover a star · C hides the panel</p>
      )}
      <button type="button" className="restore" onClick={() => setCinema(false)}>
        Controls
      </button>
      {hover && tipStyle && (
        <div className="tip" style={tipStyle}>
          <i />
          <span className="place">
            {hover.country.replace(/-/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())}
          </span>
          <span className="domain">{hover.domain}</span>
          <span className="meta">{hover.confidence < 0.35 ? "near a boundary" : "a clear neighbour"}</span>
        </div>
      )}
    </div>
  );
}
