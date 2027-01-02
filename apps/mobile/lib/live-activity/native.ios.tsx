/**
 * The show-day Live Activity: lock screen, Dynamic Island and StandBy. What it
 * says is worked out in `livePlan` (`@showbook/shared`); this only draws it.
 */
import { Platform } from 'react-native';
import { HStack, Image, Link, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  background,
  font,
  foregroundStyle,
  frame,
  kerning,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity } from 'expo-widgets';
import type { LivePlan } from '@showbook/shared';
import type { LiveActivityNative } from './native-types';

type Props = LivePlan & { ticketsUrl: string };

// Turned into text and run by the widget, so it can't use anything declared
// outside it except the imported components. iOS cuts the lock screen's card
// off at 160 points, which is why the sizes are fixed.
export const showDay = createLiveActivity<Props>('ShowDay', (props, env) => {
  'widget';
  const GOLD = '#FFD166';
  const INK = '#161618';
  const SOFT = '#C9C9D1';
  const counting = props.countTo !== null && !env.isStale && Date.now() < props.countTo;
  const says = !props.hidden && (props.countTo !== null || env.isStale) ? props.later : props.pill;
  const title = props.hidden && env.isStale ? props.later : props.title;
  const long = counting && props.countTo! - Date.now() >= 3600000;
  const timer = (size: number, color: string) => (
    <Text
      timerInterval={{ lower: new Date(props.countTo! - 43200000), upper: new Date(props.countTo!) }}
      countsDown
      modifiers={[
        font({ size, weight: 'bold' }),
        monospacedDigit(),
        foregroundStyle(color),
        multilineTextAlignment('trailing'),
        lineLimit(1),
        minimumScaleFactor(0.7),
        // A timer takes all the room it is given, and ends in "…" when that is too little.
        frame({ width: (long ? 4.6 : 3.6) * size, alignment: 'trailing' }),
      ]}
    />
  );
  const line = (text: string, size: number, weight: 'regular' | 'medium' | 'semibold' | 'bold', color: string) => (
    <Text modifiers={[font({ size, weight }), foregroundStyle(color), lineLimit(1), minimumScaleFactor(0.75)]}>{text}</Text>
  );
  const button = (wide: boolean) => (
    <Link destination={props.ticketsUrl}>
      <HStack
        spacing={6}
        modifiers={[
          padding({ horizontal: 14, vertical: 9 }),
          ...(wide ? [frame({ maxWidth: 10000 })] : []),
          background(GOLD, shapes.roundedRectangle({ cornerRadius: 12 })),
        ]}
      >
        {line(props.button, 14, 'bold', INK)}
        <Image systemName={props.hidden ? 'lock' : props.button === 'Open tickets' ? 'arrow.up.right' : 'ticket'} size={12} color={INK} />
      </HStack>
    </Link>
  );
  const pill = (
    <HStack spacing={4} modifiers={[padding({ horizontal: 10, vertical: 3 }), background(GOLD, shapes.capsule())]}>
      {counting ? timer(13, INK) : null}
      {line(counting ? props.countWords : says, 13, 'bold', INK)}
    </HStack>
  );
  const ticket = <Image systemName="ticket.fill" size={14} color={GOLD} />;

  return {
    banner: (
      <VStack
        alignment="leading"
        spacing={4}
        modifiers={[padding({ horizontal: 16, vertical: 12 }), frame({ maxWidth: 10000, alignment: 'leading' }), background('#17181F')]}
      >
        <HStack>
          <Text modifiers={[font({ size: 11, weight: 'bold' }), kerning(1.2), foregroundStyle(SOFT)]}>SHOWBOOK</Text>
          <Spacer />
          {pill}
        </HStack>
        {line(title, 19, 'bold', '#FFFFFF')}
        {line(props.place, 14, 'regular', SOFT)}
        {props.hidden ? null : (
          <HStack>
            {line(props.seat ?? '', 15, 'bold', '#FFFFFF')}
            <Spacer />
            {line(props.foot, 12, 'regular', SOFT)}
          </HStack>
        )}
        <HStack spacing={14} modifiers={[padding({ top: 2 })]}>
          {props.times.map(({ label, value }) => (
            <VStack key={label} alignment="leading" spacing={0}>
              {line(label, 12, 'regular', SOFT)}
              {line(value, 14, 'bold', '#FFFFFF')}
            </VStack>
          ))}
          {props.hidden ? null : <Spacer />}
          {button(props.hidden)}
        </HStack>
      </VStack>
    ),
    // Apple Watch and CarPlay.
    bannerSmall: (
      <VStack alignment="leading" spacing={3} modifiers={[padding({ horizontal: 10, vertical: 8 }), frame({ maxWidth: 10000, alignment: 'leading' }), background('#17181F')]}>
        {line(title, 15, 'bold', '#FFFFFF')}
        {pill}
      </VStack>
    ),
    compactLeading: ticket,
    compactTrailing: counting ? timer(13, '#FFFFFF') : line(props.hidden ? 'Showbook' : says, 13, 'bold', '#FFFFFF'),
    minimal: ticket,
    expandedLeading: (
      <HStack spacing={6} modifiers={[padding({ leading: 4 })]}>
        {ticket}
        {line(counting ? props.countLabel : 'Showbook', 13, 'medium', SOFT)}
      </HStack>
    ),
    expandedTrailing: (
      <HStack modifiers={[padding({ trailing: 4 })]}>
        {counting ? timer(15, '#FFFFFF') : line(says, 14, 'bold', '#FFFFFF')}
      </HStack>
    ),
    expandedBottom: (
      <VStack alignment="leading" spacing={3} modifiers={[frame({ maxWidth: 10000, alignment: 'leading' }), padding({ horizontal: 4 })]}>
        {line(title, 18, 'bold', '#FFFFFF')}
        {line(props.place, 13, 'regular', SOFT)}
        {props.seat ? line(props.seat, 14, 'bold', '#FFFFFF') : null}
        {button(true)}
      </VStack>
    ),
  };
});

/** expo-widgets' answer when the person turned Live Activities off for the app. */
const TURNED_OFF = /LiveActivitiesNotSupported|not supported on this device/;

async function dismiss(activities: ReturnType<typeof showDay.getInstances>): Promise<void> {
  const ended = await Promise.allSettled(activities.map((one) => one.end('immediate')));
  const failed = ended.find((one) => one.status === 'rejected');
  if (failed) throw failed.reason;
}

/** An iPad has room for the show's Overview, which says more. */
const isIPhone = Platform.OS === 'ios' && !Platform.isPad;

export const liveActivityNative: LiveActivityNative | null = isIPhone
  ? {
      running: () => showDay.getInstances().length > 0,
      async show(plan, links, staleAt) {
        const props = { ...plan, ticketsUrl: links.button };
        const stale = staleAt === null ? undefined : new Date(staleAt);
        const [current, ...extra] = showDay.getInstances();
        await Promise.all(extra.map((one) => one.end('immediate')));
        if (current) {
          await current.update(props, stale);
          return 'on';
        }
        try {
          showDay.start(props, links.open, stale);
          return 'on';
        } catch (err) {
          if (TURNED_OFF.test(String(err))) return 'off';
          throw err;
        }
      },
      end: () => dismiss(showDay.getInstances()),
      clearEnded: () => dismiss(showDay.getEndedInstances()),
    }
  : null;
