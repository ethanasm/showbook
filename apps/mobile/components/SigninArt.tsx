/**
 * The picture on the sign-in screen: four tickets, one per kind of show, with
 * a setlist, a countdown and an announcement in front. They shoot up once
 * when the screen opens; with Reduce Motion on they are just there.
 *
 * The pieces are pictures of the website's own (apps/web/app/(auth)/signin/
 * SigninStage.tsx), made by `node scripts/export-signin-art.mjs`. Their places
 * below match the narrow layout in the website's signin.css, on a board 900
 * wide, so change both together. Decorative: hidden from screen readers.
 *
 * Not under `assets/`: that folder is a native path, and a change there needs
 * a new app build. These ship with the JS bundle.
 */

import React from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  View,
  type ImageSourcePropType,
} from 'react-native';

/** Board pixels of shadow room around each exported picture. */
const PAD = 60;
/** The board's bottom edge as shown, and its width, in board pixels. */
const BOARD_BOTTOM = 862;
const BOARD_WIDTH = 745;
const BOARD_CENTRE = 452;
const BOARD_TOP = 117;
/** Room at the top for the logo. */
const LOGO_ROOM = 60;

interface TicketPiece {
  source: ImageSourcePropType;
  width: number;
  /** The board x the ticket turns around, and its length above that point. */
  x: number;
  length: number;
  turn: number;
  delay: number;
}

// Back to front.
const TICKETS: TicketPiece[] = [
  {
    source: require('../images/signin/theatre.webp') as number,
    width: 300,
    x: 380,
    length: 730,
    turn: -19,
    delay: 380,
  },
  {
    source: require('../images/signin/festival.webp') as number,
    width: 300,
    x: 560,
    length: 850,
    turn: 11,
    delay: 510,
  },
  {
    source: require('../images/signin/comedy.webp') as number,
    width: 300,
    x: 565,
    length: 640,
    turn: 21,
    delay: 640,
  },
  {
    source: require('../images/signin/concert.webp') as number,
    width: 350,
    x: 450,
    length: 900,
    turn: -5,
    delay: 250,
  },
];

const CARDS = [
  {
    source: require('../images/signin/setlist.webp') as number,
    left: 100,
    top: 560,
    width: 290,
    height: 174,
    turn: -7,
    delay: 1200,
  },
  {
    source: require('../images/signin/news.webp') as number,
    left: 404,
    top: 706,
    width: 372,
    height: 97,
    turn: 4,
    delay: 1380,
  },
  {
    source: require('../images/signin/countdown.webp') as number,
    left: 694,
    top: 584,
    width: 128,
    height: 128,
    turn: 9,
    delay: 1750,
  },
];

const PIECES = TICKETS.length + CARDS.length;

export function SigninArt({
  topInset,
  overlap,
}: {
  /** Height of the status bar the picture runs under. */
  topInset: number;
  /** How far the sheet below covers the picture's bottom edge. */
  overlap: number;
}): React.JSX.Element {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const progress = React.useRef(
    Array.from({ length: PIECES }, () => new Animated.Value(0)),
  ).current;

  React.useEffect(() => {
    let cancelled = false;
    let run: Animated.CompositeAnimation | null = null;
    const land = () => progress.forEach((value) => value.setValue(1));
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (cancelled) return;
      if (reduce) {
        land();
        return;
      }
      run = Animated.parallel([
        ...TICKETS.map((ticket, i) =>
          Animated.timing(progress[i]!, {
            toValue: 1,
            delay: ticket.delay,
            duration: 850,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ),
        ...CARDS.map((card, i) =>
          Animated.spring(progress[TICKETS.length + i]!, {
            toValue: 1,
            delay: card.delay,
            speed: 18,
            bounciness: 10,
            useNativeDriver: true,
          }),
        ),
      ]);
      run.start();
    }, land);
    return () => {
      cancelled = true;
      run?.stop();
    };
  }, [progress]);

  const shown = size.height - overlap - topInset;
  const u = Math.max(
    0,
    Math.min((shown - LOGO_ROOM) / (BOARD_BOTTOM - BOARD_TOP), size.width / BOARD_WIDTH),
  );
  const boardLeft = size.width / 2 - BOARD_CENTRE * u;
  const boardTop = size.height - overlap - BOARD_BOTTOM * u;

  return (
    <View
      style={styles.stage}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize({ width, height });
      }}
      testID="signin-art"
    >
      {u > 0 ? (
        <>
          {TICKETS.map((ticket, i) => {
            const height = (ticket.length + 20 + 2 * PAD) * u;
            return (
              <Animated.Image
                key={ticket.turn}
                source={ticket.source}
                style={[
                  styles.piece,
                  {
                    left: boardLeft + (ticket.x - ticket.width / 2 - PAD) * u,
                    top: boardTop + (1000 - ticket.length - PAD) * u,
                    width: (ticket.width + 2 * PAD) * u,
                    height,
                    // The point every ticket fans out from, below the board.
                    transformOrigin: ['50%', height - (20 + PAD) * u, 0],
                    transform: [
                      {
                        rotate: progress[i]!.interpolate({
                          inputRange: [0, 0.75, 1],
                          outputRange: ['0deg', `${ticket.turn * 1.12}deg`, `${ticket.turn}deg`],
                        }),
                      },
                      {
                        translateY: progress[i]!.interpolate({
                          inputRange: [0, 0.75, 1],
                          outputRange: [1000 * u, -46 * u, 0],
                        }),
                      },
                    ],
                  },
                ]}
              />
            );
          })}
          {CARDS.map((card, i) => (
            <Animated.Image
              key={card.turn}
              source={card.source}
              style={[
                styles.piece,
                {
                  left: boardLeft + (card.left - PAD) * u,
                  top: boardTop + (card.top - PAD) * u,
                  width: (card.width + 2 * PAD) * u,
                  height: (card.height + 2 * PAD) * u,
                  transform: [
                    { rotate: `${card.turn}deg` },
                    { scale: progress[TICKETS.length + i]! },
                  ],
                },
              ]}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    flexGrow: 1,
    flexBasis: 300,
    minHeight: 300,
    overflow: 'hidden',
  },
  piece: {
    position: 'absolute',
  },
});
