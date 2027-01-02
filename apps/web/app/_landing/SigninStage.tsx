import type { ReactNode } from 'react';
import Image from 'next/image';

/**
 * The picture on the sign-in screen: four tickets, one per kind of show, with
 * a setlist, a countdown and an announcement in front. Decorative, so it is
 * hidden from assistive tech and nothing in it is a real control. The shows
 * are made up; the photo is CC0 (docs/specs/design-system.md, "Sign-in
 * picture"). Sizes, places and motion are in signin.css.
 *
 * The phone app shows pictures exported from this component. After a change
 * here run `node scripts/export-signin-art.mjs`.
 */
const SCALLOPS = [0, 1, 2, 3, 4];
const RAYS = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8);

function ray(angle: number): string {
  const point = (a: number) =>
    `${(150 + 640 * Math.cos(a)).toFixed(1)} ${(330 + 640 * Math.sin(a)).toFixed(1)}`;
  return `M150 330L${point(angle - 0.1)}L${point(angle + 0.1)}Z`;
}

function Art({ children }: { children: ReactNode }) {
  return (
    <svg className="signin-art__pattern" viewBox="0 0 300 900" preserveAspectRatio="xMidYMin slice">
      {children}
    </svg>
  );
}

function Ticket({
  kind,
  label,
  date,
  name,
  children,
}: {
  kind: 'concert' | 'theatre' | 'comedy' | 'festival';
  label: string;
  date: string;
  name: [string, string];
  children: ReactNode;
}) {
  return (
    <div className={`signin-art__lift signin-art__lift--${kind}`}>
      <div className={`signin-art__ticket signin-art__ticket--${kind}`} data-art={kind}>
        {children}
        <div className="signin-art__head">
          <span>{label}</span>
          <span>{date}</span>
        </div>
        <div className="signin-art__name">
          {name[0]}
          <br />
          {name[1]}
        </div>
      </div>
    </div>
  );
}

export function SigninStage() {
  return (
    <aside className="signin__stage" aria-hidden="true" data-audit-bleed="">
      <div className="signin-art">
        <Ticket kind="theatre" label="Theatre" date="Nov 21" name={['Oh,', 'Mary!']}>
          <Art>
            {SCALLOPS.map((i) => (
              <rect key={i} x={i * 64 + 4} y={262} width={30} height={640} fill="#A8141F" />
            ))}
            {SCALLOPS.map((i) => (
              <circle key={i} cx={i * 64 + 32} cy={264} r={32} fill="#FFB3A7" />
            ))}
            <rect y={230} width={320} height={34} fill="#FFB3A7" />
          </Art>
        </Ticket>
        <Ticket kind="festival" label="Festival" date="Jun 5" name={['Gov', 'Ball']}>
          <Art>
            {RAYS.map((angle) => (
              <path key={angle} d={ray(angle)} fill="#6FE3C4" opacity={0.55} />
            ))}
            <circle cx={150} cy={330} r={74} fill="#FFD166" />
          </Art>
        </Ticket>
        <Ticket kind="comedy" label="Comedy" date="Jan 14" name={['John', 'Mulaney']}>
          <Art>
            <g className="signin-art__laugh">
              <text x={20} y={300}>HA</text>
              <text x={146} y={300} opacity={0.6}>HA</text>
              <text x={20} y={392} opacity={0.6}>HA</text>
              <text x={146} y={392}>HA</text>
            </g>
          </Art>
        </Ticket>
        <Ticket kind="concert" label="Concert" date="Dec 19" name={['Perfume', 'Genius']}>
          <div className="signin-art__photo">
            <Image src="/signin-crowd.webp" alt="" fill sizes="(min-width: 900px) 420px, 240px" priority />
          </div>
        </Ticket>

        <div className="signin-art__card signin-art__setlist" data-art="setlist">
          <p>
            Setlist <span>15 songs</span>
          </p>
          <ol>
            <li>Slip Away</li>
            <li>On the Floor</li>
            <li>Queen</li>
          </ol>
        </div>
        <div className="signin-art__card signin-art__news" data-art="news">
          <div className="signin-art__day">
            Feb <b>19</b>
          </div>
          <div>
            <p>Waxahatchee</p>
            <small>Just announced</small>
          </div>
          <span className="signin-art__save">Watch</span>
        </div>
        <div className="signin-art__countdown" data-art="countdown">
          <b>15</b>days to go
        </div>
      </div>
    </aside>
  );
}
