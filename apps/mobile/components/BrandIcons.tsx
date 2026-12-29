/**
 * Brand-recognizable SVG marks for external-link affordances. Using the
 * official-style Spotify/Ticketmaster marks (rather than generic lucide
 * icons) makes it obvious at a glance that a tap opens the third-party
 * app/site.
 */

import React from 'react';
import Svg, { Circle, Path, Rect, Text as SvgText } from 'react-native-svg';

/**
 * The lucide-react-native icon prop signature, accepted (and ignored
 * apart from `size`) so these marks are drop-in compatible anywhere a
 * lucide icon is plumbed through via a `ComponentType<…>` slot.
 */
interface MarkProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export function SpotifyMark({ size = 14 }: MarkProps): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 168 168">
      <Circle cx={84} cy={84} r={84} fill="#1DB954" />
      <Path
        fill="#fff"
        d="M119.27 119.7c-1.6 2.62-5.04 3.45-7.66 1.84-21-12.84-47.43-15.74-78.57-8.62-2.99.68-5.97-1.19-6.66-4.18-.68-2.99 1.19-5.97 4.18-6.66 34.04-7.78 63.27-4.42 86.86 9.97 2.62 1.6 3.45 5.04 1.85 7.66zm9.92-22.06c-2.01 3.27-6.29 4.3-9.55 2.29-24.04-14.78-60.7-19.06-89.13-10.43-3.67 1.11-7.55-.96-8.66-4.62-1.11-3.67.96-7.54 4.62-8.66 32.49-9.86 72.89-5.08 100.5 11.87 3.27 2.01 4.3 6.29 2.29 9.56zm.85-22.97c-28.83-17.12-76.39-18.7-103.93-10.34-4.4 1.34-9.05-1.15-10.39-5.55-1.34-4.4 1.15-9.05 5.55-10.39 31.6-9.59 84.04-7.74 117.21 11.95 3.96 2.35 5.26 7.46 2.91 11.42-2.35 3.96-7.46 5.26-11.42 2.91z"
      />
    </Svg>
  );
}

/** A plain note in Apple Music's red. Apple's own mark may only be used as its badge. */
export function AppleMusicMark({ size = 14 }: MarkProps): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={12} fill="#D60017" />
      <Path
        fill="none"
        stroke="#fff"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.5 16.2V7.6l7-1.6v8.6"
      />
      <Circle cx={7.8} cy={16.2} r={1.8} fill="#fff" />
      <Circle cx={14.8} cy={14.6} r={1.8} fill="#fff" />
    </Svg>
  );
}

export function GoogleMapsMark({ size = 14 }: MarkProps): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill="#EA4335"
        d="M12 0C7.31 0 3.5 3.81 3.5 8.5c0 6.38 8.5 15.5 8.5 15.5s8.5-9.12 8.5-15.5C20.5 3.81 16.69 0 12 0z"
      />
      <Circle cx={12} cy={8.5} r={3} fill="#fff" />
    </Svg>
  );
}

export function TicketmasterMark({ size = 14 }: MarkProps): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Rect width={32} height={32} rx={6} fill="#026CDF" />
      <SvgText
        x={16}
        y={22}
        textAnchor="middle"
        fontFamily="System"
        fontWeight="800"
        fontSize={15}
        fill="#fff"
      >
        tm
      </SvgText>
    </Svg>
  );
}

export function SetlistfmMark({ size = 14 }: MarkProps): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Rect width={32} height={32} rx={6} fill="#0093C3" />
      <SvgText
        x={16}
        y={22}
        textAnchor="middle"
        fontFamily="System"
        fontWeight="800"
        fontSize={15}
        fill="#fff"
      >
        sf
      </SvgText>
    </Svg>
  );
}
