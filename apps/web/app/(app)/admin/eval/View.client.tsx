"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import "@/components/preferences/settings.css";
import { SpecialEventRulesSection } from "./SpecialEventRulesSection.client";

interface CalibrationBin {
  lower: number;
  upper: number;
  predictions: number;
  meanProbability: number;
  empiricalRate: number;
  delta: number;
}

interface StyleSummary {
  style: string;
  predictions: number;
  brier: number;
  precisionTop10: number;
  recallActual: number;
  recallTop15: number;
  calibrationError: number;
}

function formatScore(n: number | null | undefined): string {
  if (typeof n !== "number" || Number.isNaN(n)) return "—";
  return n.toFixed(3);
}

function formatPct(n: number | null | undefined): string {
  if (typeof n !== "number" || Number.isNaN(n)) return "—";
  return `${(n * 100).toFixed(1)}%`;
}

function MetricCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="set-metric">
      <span className="set-metric__label">{label}</span>
      <span className="set-metric__value">{value}</span>
      {hint && <span className="set-metric__hint">{hint}</span>}
    </div>
  );
}

interface ChartPoint {
  ranAt: Date;
  brier: number;
  p10: number;
}

function MiniChart({ points }: { points: ChartPoint[] }) {
  if (points.length === 0) {
    return <p className="set-hint">No runs yet</p>;
  }
  const width = 640;
  const height = 180;
  const pad = 24;
  const xs = points.map((p) => p.ranAt.getTime());
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const xRange = Math.max(1, maxX - minX);

  const brierPath = points
    .map((p, i) => {
      const x = pad + ((p.ranAt.getTime() - minX) / xRange) * (width - 2 * pad);
      const yClamped = Math.min(0.5, Math.max(0, p.brier));
      const y = pad + (1 - yClamped / 0.5) * (height - 2 * pad);
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  const p10Path = points
    .map((p, i) => {
      const x = pad + ((p.ranAt.getTime() - minX) / xRange) * (width - 2 * pad);
      const yClamped = Math.min(1, Math.max(0, p.p10));
      const y = pad + (1 - yClamped) * (height - 2 * pad);
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", height: "auto", display: "block" }}
      aria-label="Brier and Precision@10 over time"
    >
      <line
        x1={pad}
        x2={width - pad}
        y1={height - pad}
        y2={height - pad}
        stroke="var(--rule)"
        strokeWidth={1}
      />
      <line
        x1={pad}
        x2={pad}
        y1={pad}
        y2={height - pad}
        stroke="var(--rule)"
        strokeWidth={1}
      />
      <path
        d={brierPath}
        stroke="var(--ink)"
        strokeWidth={1.5}
        fill="none"
      />
      <path
        d={p10Path}
        stroke="var(--ink)"
        strokeWidth={1.5}
        strokeDasharray="3 3"
        fill="none"
      />
      {points.map((p, i) => {
        const x = pad + ((p.ranAt.getTime() - minX) / xRange) * (width - 2 * pad);
        const yBrier =
          pad + (1 - Math.min(0.5, Math.max(0, p.brier)) / 0.5) * (height - 2 * pad);
        const yP10 = pad + (1 - Math.min(1, Math.max(0, p.p10))) * (height - 2 * pad);
        return (
          <g key={i}>
            <circle cx={x} cy={yBrier} r={2} fill="var(--ink)" />
            <circle cx={x} cy={yP10} r={2} fill="var(--ink)" />
          </g>
        );
      })}
    </svg>
  );
}

function CalibrationCurve({ bins }: { bins: CalibrationBin[] }) {
  if (bins.length === 0) return null;
  const width = 320;
  const height = 320;
  const pad = 32;

  // Diagonal reference (perfect calibration).
  const diag = `M ${pad} ${height - pad} L ${width - pad} ${pad}`;

  const points = bins.filter((b) => b.predictions > 0);
  const linePath = points
    .map((b, i) => {
      const x = pad + b.meanProbability * (width - 2 * pad);
      const y = pad + (1 - b.empiricalRate) * (height - 2 * pad);
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", maxWidth: 320, height: "auto", display: "block" }}
      aria-label="Calibration curve — predicted probability vs. empirical hit rate"
    >
      <rect
        x={pad}
        y={pad}
        width={width - 2 * pad}
        height={height - 2 * pad}
        fill="none"
        stroke="var(--rule)"
      />
      <path d={diag} stroke="var(--faint)" strokeDasharray="3 3" />
      {points.length >= 2 && (
        <path d={linePath} stroke="var(--ink)" strokeWidth={1.5} fill="none" />
      )}
      {points.map((b, i) => {
        const x = pad + b.meanProbability * (width - 2 * pad);
        const y = pad + (1 - b.empiricalRate) * (height - 2 * pad);
        const r = Math.max(2, Math.min(8, Math.sqrt(b.predictions) * 1.2));
        return <circle key={i} cx={x} cy={y} r={r} fill="var(--ink)" opacity={0.7} />;
      })}
      <text x={pad} y={height - 6} fontSize={9} fill="var(--muted)">
        predicted →
      </text>
      <text x={4} y={pad + 4} fontSize={9} fill="var(--muted)">
        actual ↑
      </text>
    </svg>
  );
}

const STYLE_COLS = "minmax(0, 1fr) repeat(5, 88px)";
const RECENT_COLS = "minmax(0, 1.4fr) minmax(0, 0.8fr) repeat(4, 72px) 24px";

export default function EvalView() {
  const summary = trpc.eval.summary.useQuery({ days: 30 });
  const latest = trpc.eval.latest.useQuery();
  const recent = trpc.eval.recentShows.useQuery({ limit: 25 });
  const rerunMutation = trpc.eval.rerunShow.useMutation({
    onSuccess: () => {
      recent.refetch();
      latest.refetch();
    },
  });
  const [activeRow, setActiveRow] = useState<string | null>(null);

  const chartPoints = useMemo<ChartPoint[]>(() => {
    if (!summary.data) return [];
    return [...summary.data]
      .reverse()
      .map((r) => ({
        ranAt: new Date(r.ranAt),
        brier: r.brierScore,
        p10: r.precisionTop10,
      }));
  }, [summary.data]);

  const latestRun = latest.data;
  const styleRows: StyleSummary[] = useMemo(() => {
    if (!latestRun) return [];
    const raw = (latestRun.byStyle ?? []) as unknown as StyleSummary[];
    return raw;
  }, [latestRun]);
  const recentRows = recent.data ?? [];

  return (
    <div className="set-page">
      <header className="set-head">
        <span className="set-eyebrow">
          Settings · <Link href="/admin">Admin</Link>
        </span>
        <h1 className="set-title">Setlist eval harness</h1>
        <p className="set-sub">
          Shadow-mode back-test of the §4c predicted-setlist algorithm. Phase
          4 records numbers; Phase 5 turns them into a release gate. Cron at
          03:00 ET; manual re-run available per show.
        </p>
      </header>

      <EvalSection
        title="Latest run"
        sub={
          latestRun
            ? `Ran ${new Date(latestRun.ranAt).toLocaleString()} · window ${latestRun.windowDays}d`
            : "No runs recorded yet — wait for the 03:00 ET cron"
        }
      >
        <div className="set-metrics">
          <MetricCard
            label="Brier (mean)"
            value={formatScore(latestRun?.brierScore)}
            hint="lower is better"
          />
          <MetricCard
            label="Precision@10"
            value={formatPct(latestRun?.precisionTop10)}
            hint="stable-gate metric"
          />
          <MetricCard
            label="Recall@15"
            value={formatPct(latestRun?.recallTop15)}
            hint="rotating-gate (SI-14)"
          />
          <MetricCard
            label="Predictions"
            value={latestRun ? String(latestRun.predictions) : "—"}
            hint="songs scored"
          />
        </div>
      </EvalSection>

      <div className="set-cols">
        <EvalSection
          title="Trailing 30 days"
          sub="Brier (solid, left axis 0→0.5) vs. P@10 (dashed, right axis 0→1)"
        >
          <div className="dbk-card set-card">
            <MiniChart points={chartPoints} />
            <div className="set-legend">
              <span className="set-legend__item">
                <span className="set-legend__swatch" aria-hidden="true" />
                Brier (0–0.5)
              </span>
              <span className="set-legend__item">
                <span
                  className="set-legend__swatch set-legend__swatch--dashed"
                  aria-hidden="true"
                />
                Precision@10 (0–1)
              </span>
            </div>
          </div>
        </EvalSection>

        <EvalSection
          title="Calibration curve (latest)"
          sub="Each dot is one probability bin; dot size = bin count. Hugging the diagonal is well-calibrated."
        >
          <div className="dbk-card set-card">
            <CalibrationCurve
              bins={(latestRun?.calibrationCurve ?? []) as CalibrationBin[]}
            />
          </div>
        </EvalSection>
      </div>

      {styleRows.length > 0 && (
        <EvalSection
          title="Per-style breakdown"
          sub="Phase 1 ships stable only; rotating / theatrical / improvised come from Phase 5+."
        >
          <div
            className="set-table"
            role="table"
            aria-label="Per-style breakdown"
            style={{ "--set-cols": STYLE_COLS } as React.CSSProperties}
          >
            <div className="set-table__head" role="row">
              <span role="columnheader">Style</span>
              <span role="columnheader">Brier</span>
              <span role="columnheader">P@10</span>
              <span role="columnheader">R@15</span>
              <span role="columnheader">Cal. err.</span>
              <span role="columnheader">Preds</span>
            </div>
            {styleRows.map((s) => (
              <div key={s.style} className="set-table__row" role="row">
                <span className="set-table__cell set-table__cell--lead" role="cell">
                  {s.style}
                </span>
                <span className="set-table__cell" role="cell" data-label="Brier">
                  {formatScore(s.brier)}
                </span>
                <span className="set-table__cell" role="cell" data-label="P@10">
                  {formatPct(s.precisionTop10)}
                </span>
                <span className="set-table__cell" role="cell" data-label="R@15">
                  {formatPct(s.recallTop15)}
                </span>
                <span className="set-table__cell" role="cell" data-label="Cal. err.">
                  {formatPct(s.calibrationError)}
                </span>
                <span className="set-table__cell" role="cell" data-label="Preds">
                  {s.predictions}
                </span>
              </div>
            ))}
          </div>
        </EvalSection>
      )}

      <EvalSection
        title="Most recent show evaluations"
        sub="Per-(performer, date) back-test rows. Click a row to expand the predicted-vs-played comparison."
      >
        <div
          className="set-table"
          style={{ "--set-cols": RECENT_COLS } as React.CSSProperties}
        >
          <div className="set-table__head" aria-hidden="true">
            <span>Performer</span>
            <span>Date</span>
            <span>Brier</span>
            <span>P@10</span>
            <span>R@15</span>
            <span>Sample</span>
            <span />
          </div>
          {recentRows.map((row) => {
            const open = activeRow === row.id;
            const panelId = `eval-row-${row.id}`;
            return (
              <div key={row.id} className="set-evalrow">
                <button
                  type="button"
                  className="set-table__row"
                  aria-expanded={open}
                  aria-controls={open ? panelId : undefined}
                  aria-label={`${row.performerName}, ${row.performanceDate}: Brier ${formatScore(row.brier)}, P@10 ${formatPct(row.precisionTop10)}, R@15 ${formatPct(row.recallTop15 ?? 0)}, sample ${row.sampleSize}`}
                  onClick={() => setActiveRow(open ? null : row.id)}
                >
                  <span className="set-table__cell set-table__cell--lead">
                    {row.performerName}
                  </span>
                  <span className="set-table__cell" data-label="Date">
                    {row.performanceDate}
                  </span>
                  <span className="set-table__cell" data-label="Brier">
                    {formatScore(row.brier)}
                  </span>
                  <span className="set-table__cell" data-label="P@10">
                    {formatPct(row.precisionTop10)}
                  </span>
                  <span className="set-table__cell" data-label="R@15">
                    {formatPct(row.recallTop15 ?? 0)}
                  </span>
                  <span className="set-table__cell" data-label="Sample">
                    {row.sampleSize}
                  </span>
                  <span className="set-table__cell set-table__cell--bare set-chev" aria-hidden="true">
                    {open ? "▾" : "▸"}
                  </span>
                </button>
                {open && (
                  <div id={panelId} className="set-expand">
                    <div className="set-actions">
                      <Button
                        variant="soft"
                        size="sm"
                        disabled={rerunMutation.isPending}
                        onClick={() =>
                          row.tourSetlistId &&
                          rerunMutation.mutate({
                            tourSetlistId: row.tourSetlistId,
                          })
                        }
                      >
                        {rerunMutation.isPending ? "Re-running…" : "Re-run for show"}
                      </Button>
                      {rerunMutation.error && (
                        <span className="set-error">{rerunMutation.error.message}</span>
                      )}
                    </div>
                    <div className="set-expand__cols">
                      <div>
                        <h3 className="set-expand__title">Predicted (top 15)</h3>
                        <ol className="set-songs">
                          {[...row.predicted]
                            .sort((a, b) => b.probability - a.probability)
                            .slice(0, 15)
                            .map((p, i) => (
                              <li
                                key={`${p.title}-${i}`}
                                className={p.hit ? undefined : "set-song--miss"}
                              >
                                <span className="set-song__row">
                                  <span>{p.title}</span>
                                  <span className="set-song__prob">
                                    {(p.probability * 100).toFixed(0)}%
                                  </span>
                                </span>
                              </li>
                            ))}
                        </ol>
                      </div>
                      <div>
                        <h3 className="set-expand__title">Actual</h3>
                        <ol className="set-songs">
                          {row.actual.map((title, i) => (
                            <li key={`${title}-${i}`}>{title}</li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {recentRows.length === 0 && (
            <p className="set-hint">
              No per-show eval rows yet. Will populate after the next cron run.
            </p>
          )}
        </div>
      </EvalSection>

      <SpecialEventRulesSection />
    </div>
  );
}

function EvalSection({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children: React.ReactNode;
}) {
  return (
    <section className="set-section">
      <div className="set-section__head">
        <h2 className="set-section__title">{title}</h2>
        <p className="set-section__sub">{sub}</p>
      </div>
      {children}
    </section>
  );
}
