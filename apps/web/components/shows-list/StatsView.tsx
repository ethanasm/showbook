"use client";

import Link from "next/link";
import { Card } from "@/components/design-system";
import { KIND_LABELS } from "@/lib/kind-icons";
import { useWidthClass } from "@/lib/useWidthClass";
import { MONTH_NAMES, type ShowData, type StatsTimeframe } from "./helpers";
import { computeStats, formatSpent, type RankedEntry } from "./stats";
import "@/components/design-system/datebook.css";
import "./shows-list.css";

/**
 * Stats view for the Shows page: headline tiles, shows by month for this
 * year, most seen artists, most frequented venues, the kind mix and the
 * year's superlatives. The numbers come from `computeStats`.
 */
export interface StatsViewProps {
  shows: ShowData[];
  timeframe: StatsTimeframe;
  onTimeframeChange: (next: StatsTimeframe) => void;
}

const TIMEFRAMES: { k: StatsTimeframe; l: string }[] = [
  { k: "year", l: "This year" },
  { k: "5years", l: "Last 5 yrs" },
  { k: "all", l: "All time" },
];

function RankList({
  title,
  sub,
  entries,
  hrefFor,
  countSuffix,
}: {
  title: string;
  sub: string;
  entries: RankedEntry[];
  hrefFor: (e: RankedEntry) => string | null;
  countSuffix: string;
}) {
  return (
    <Card>
      <div className="sl-card-head">
        <h2 className="sl-card-title">{title}</h2>
        <span className="sl-card-sub">{sub}</span>
      </div>
      {entries.length === 0 && <p className="sl-none">No data</p>}
      {entries.map((e, i) => {
        const href = hrefFor(e);
        const content = (
          <>
            <span className="sl-rank__pos">{i + 1}</span>
            <span className="sl-rank__text">
              <span className="sl-rank__name">{e.name}</span>
              {e.detail && <span className="sl-rank__detail">{e.detail}</span>}
            </span>
            <span className="sl-rank__n">
              {e.count}
              {countSuffix}
            </span>
          </>
        );
        return href ? (
          <Link key={e.name} href={href} className="sl-rank">
            {content}
          </Link>
        ) : (
          <div key={e.name} className="sl-rank">
            {content}
          </div>
        );
      })}
    </Card>
  );
}

export function StatsView({ shows, timeframe, onTimeframeChange }: StatsViewProps) {
  const compact = useWidthClass() === "compact";
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const st = computeStats(shows, timeframe, now);
  const tf = st.timeframeLabel.toLowerCase();

  const tiles: { label: string; value: string; sub: string }[] = [
    { label: "Shows", value: String(st.total), sub: tf === "all time" ? "all time" : tf },
    {
      label: "Spent",
      value: formatSpent(st.totalSpent, compact),
      sub: st.total > 0 ? `avg $${st.avgPerShow} / show` : "",
    },
    { label: "Venues", value: String(st.uniqueVenues), sub: `${st.rotationVenues} in rotation` },
    {
      label: "Artists",
      value: String(st.uniqueArtists),
      sub: `+ ${st.newArtistsThisYear} new in ${currentYear}`,
    },
  ];

  const maxMonth = Math.max(1, ...st.rhythm.map((m) => m.attended + m.ticketed));
  // Bar height in px for one show, so the tallest month fills the chart.
  const unit = Math.min(36, Math.floor((compact ? 130 : 160) / maxMonth));

  return (
    <div className="sl-stats">
      <div className="sl-stats__bar">
        <div className="sl-seg" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map(({ k, l }) => (
            <button
              key={k}
              type="button"
              className="sl-seg__btn"
              aria-pressed={timeframe === k}
              data-testid={`stats-timeframe-${k}`}
              onClick={() => onTimeframeChange(k)}
            >
              {l}
            </button>
          ))}
        </div>
        <span className="sl-stats__range">
          {st.timeframeLabel} · {st.total} show{st.total !== 1 ? "s" : ""}
        </span>
      </div>

      <div className="sl-tiles">
        {tiles.map((t) => (
          <Card key={t.label} className="sl-tile">
            <div className="sl-tile__label">{t.label}</div>
            <div className="sl-tile__value">{t.value}</div>
            {t.sub && <div className="sl-tile__sub">{t.sub}</div>}
          </Card>
        ))}
      </div>

      <Card>
        <div className="sl-card-head">
          <div>
            <h2 className="sl-card-title">Shows by month, {currentYear}</h2>
            <span className="sl-card-sub">
              {st.ytdShows} {st.ytdShows === 1 ? "show" : "shows"} year-to-date
              {st.ytdShows > 0 && ` · pace for ~${st.pace}`}
            </span>
          </div>
          <div className="sl-legend">
            <span className="sl-legend__key">
              <span className="sl-legend__swatch" aria-hidden="true" /> attended
            </span>
            <span className="sl-legend__key">
              <span className="sl-legend__swatch sl-legend__swatch--ticketed" aria-hidden="true" />{" "}
              have tickets
            </span>
          </div>
        </div>
        <div className="sl-chart" role="list" aria-label={`Shows by month, ${currentYear}`}>
          {st.rhythm.map((m, i) => {
            const n = m.attended + m.ticketed;
            const name = MONTH_NAMES[i]!;
            return (
              <div
                key={name}
                className="sl-chart__col"
                role="listitem"
                aria-label={`${name}: ${m.attended} attended, ${m.ticketed} have tickets`}
              >
                {i === currentMonth && <span className="sl-chart__today">Today</span>}
                <span className="sl-chart__n" aria-hidden="true">
                  {n > 0 ? n : ""}
                </span>
                {n === 0 ? (
                  <span className="sl-chart__seg sl-chart__seg--zero" aria-hidden="true" />
                ) : (
                  <span className="sl-chart__stack" aria-hidden="true">
                    {m.ticketed > 0 && (
                      <span
                        className="sl-chart__seg sl-chart__seg--ticketed"
                        style={{ height: m.ticketed * unit }}
                      />
                    )}
                    {m.attended > 0 && (
                      <span className="sl-chart__seg" style={{ height: m.attended * unit }} />
                    )}
                  </span>
                )}
                <span className="sl-chart__month" aria-hidden="true">
                  {compact ? name.slice(0, 1) : name.slice(0, 3)}
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="sl-cards">
        <Card>
          <div className="sl-card-head">
            <h2 className="sl-card-title">By kind</h2>
            <span className="sl-card-sub">all {st.total}</span>
          </div>
          {st.kindMix.length === 0 && <p className="sl-none">No data</p>}
          {st.kindMix.map(({ kind, count, pct }) => (
            <div key={kind} className={`sl-kind dbk-tone--${kind}`}>
              <span className="sl-kind__name">{KIND_LABELS[kind]}</span>
              <span className="sl-kind__track" aria-hidden="true">
                <span className="sl-kind__fill" style={{ width: `${Math.max(pct, 4)}%` }} />
              </span>
              <span className="sl-kind__n">
                {count} · {pct}%
              </span>
            </div>
          ))}
        </Card>
        <RankList
          title="Most frequented"
          sub={`venues · ${tf}`}
          entries={st.topVenues}
          hrefFor={(e) => (e.id ? `/venues/${e.id}` : null)}
          countSuffix=""
        />
        <RankList
          title="Most seen"
          sub={`artists · ${tf}`}
          entries={st.topArtists}
          hrefFor={(e) => (e.id ? `/artists/${e.id}` : null)}
          countSuffix="×"
        />
      </div>

      <section className="sl-month">
        <h2 className="sl-card-title">Superlatives, {currentYear}</h2>
        <div className="sl-supers">
        {st.superlatives.map((s) => (
          <div key={s.label} className="sl-super">
            <div className="sl-super__label">{s.label}</div>
            <div className="sl-super__value">{s.value}</div>
            {s.detail && <div className="sl-super__detail">{s.detail}</div>}
          </div>
        ))}
        </div>
      </section>
    </div>
  );
}
