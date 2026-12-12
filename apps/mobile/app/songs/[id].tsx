/**
 * Song detail — per-song "live history" view. Mirrors the web
 * `/songs/[songId]` page: title + performer link, stat tiles (times heard,
 * first heard, last heard, rarity), then a tappable timeline of each show
 * the user heard this song at.
 *
 * Reached from setlist rows on a past show (only past shows carry song
 * IDs in the `shows.songBadges` payload). Predicted setlists don't
 * link here because their songs aren't tied to corpus song rows.
 *
 * Datebook layout: one column capped at 720 below 840pt of width; at
 * 840pt and up the timeline takes the main column and the stats sit in a
 * 340pt side column.
 */

import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AlertCircle, ChevronRight } from 'lucide-react-native';

import { EmptyState } from '../../components/EmptyState';
import { QueryBoundary } from '../../components/QueryBoundary';
import { DateTile } from '../../components/design-system';
import { BackPill, CatalogSection } from '../../components/catalog/CatalogParts';
import { useMeasuredWidth } from '../../components/catalog/CatalogLayout';
import { useTheme } from '@/lib/theme';
import { LIST_ROW_GAP, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useAuth } from '@/lib/auth';
import { trpc, type RouterOutput } from '@/lib/trpc';
import {
  DETAIL_SIDE_COLUMN_WIDTH,
  DETAIL_SINGLE_COLUMN_MAX,
  detailColumns,
  formatShortDate,
} from '@/lib/catalog-display';

type UtilsClient = ReturnType<typeof trpc.useUtils>['client'];
type SongDetail = RouterOutput<UtilsClient['songs']['byId']['query']>;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Kept in the old "JAN 5, 2024" form: it is the timeline rows' accessibility label. */
function formatLongDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const monthIdx = Number(m[2]) - 1;
  return `${MONTHS[monthIdx] ?? '—'} ${Number(m[3])}, ${m[1]}`;
}

const STAT_GAP = 8;

export default function SongDetailScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const songId = typeof params.id === 'string' ? params.id : '';
  const { token } = useAuth();
  const [width, onLayout] = useMeasuredWidth(0);

  const detailQuery = trpc.songs.byId.useQuery(
    { songId },
    { enabled: Boolean(token) && songId.length > 0 },
  );

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} onLayout={onLayout}>
      <QueryBoundary
        query={detailQuery}
        loading={
          <View style={[styles.stateWrap, { paddingTop: insets.top + 8 }]}>
            <BackPill onPress={goBack} />
            <View style={styles.center}>
              <ActivityIndicator color={colors.muted} />
            </View>
          </View>
        }
        error={(err, retry) => (
          <View style={[styles.stateWrap, { paddingTop: insets.top + 8 }]}>
            <BackPill onPress={goBack} />
            <View style={styles.center}>
              <EmptyState
                icon={<AlertCircle size={40} color={colors.faint} strokeWidth={1.5} />}
                title="Couldn't load this song"
                subtitle={(err as { message?: string } | null)?.message ?? 'Try again in a moment.'}
                cta={{ label: 'Retry', onPress: retry }}
              />
            </View>
          </View>
        )}
      >
        {(data) => <SongView data={data} width={width} onBack={goBack} />}
      </QueryBoundary>
    </View>
  );
}

function SongView({
  data,
  width,
  onBack,
}: {
  data: SongDetail;
  width: number;
  onBack: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { song, timesHeard, firstHeard, lastHeard, timeline, rarity } = data;
  const wide = detailColumns(width) === 2;

  const stats: StatProps[] = [
    {
      label: 'Heard',
      value: String(timesHeard),
      sub: timesHeard === 1 ? 'time' : 'times',
    },
    {
      label: 'First heard',
      value: formatShortDate(firstHeard?.date ?? null) ?? '—',
      sub: firstHeard ? firstHeard.venueCity || firstHeard.venueName : null,
    },
    {
      label: 'Last heard',
      value: formatShortDate(lastHeard?.date ?? null) ?? '—',
      sub: lastHeard ? lastHeard.venueCity || lastHeard.venueName : null,
    },
  ];
  if (rarity) {
    stats.push({
      label: 'Rarity',
      value: `${rarity.fractionPct}%`,
      sub: `${rarity.corpusHits} of ${rarity.corpusTotal} sets, last 12 months`,
      emphasize: true,
    });
  }

  // Stat tiles: two up in the side column and on phones, four up on a
  // single column of 600pt or more.
  const columnWidth = wide
    ? DETAIL_SIDE_COLUMN_WIDTH
    : Math.min(width, DETAIL_SINGLE_COLUMN_MAX) - 32;
  const perRow = !wide && columnWidth >= 560 ? 4 : 2;
  const tileWidth = Math.max(0, Math.floor((columnWidth - STAT_GAP * (perRow - 1)) / perRow));

  const hero = (
    <View style={styles.hero}>
      <Text style={[styles.eyebrow, { color: colors.muted }]}>Song you heard live</Text>
      <Text
        accessibilityRole="header"
        style={[wide ? styles.titleWide : styles.title, { color: colors.ink }]}
        numberOfLines={3}
      >
        &ldquo;{song.title}&rdquo;
      </Text>
      {/* Plain Pressable + push: Link asChild drops the 44pt minHeight on web. */}
      <Pressable
        onPress={() => router.push(`/artists/${song.performerId}`)}
        accessibilityRole="link"
        accessibilityLabel={`Open ${song.performerName}`}
        style={({ pressed }) => [styles.performerLink, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={[styles.performerName, { color: colors.accentStrong }]} numberOfLines={1}>
          {song.performerName}
        </Text>
        <ChevronRight size={16} color={colors.accentStrong} strokeWidth={2.4} />
      </Pressable>
    </View>
  );

  const statGrid = (
    <View style={styles.statGrid}>
      {stats.map((s) => (
        <Stat key={s.label} {...s} width={tileWidth} />
      ))}
    </View>
  );

  const timelineSection = (
    <CatalogSection title="Your timeline" count={timeline.length}>
      {timeline.length === 0 ? (
        <Text style={[styles.empty, { color: colors.muted }]}>No appearances on file yet.</Text>
      ) : (
        <View style={styles.timeline}>
          {timeline.map((row, idx) =>
            row.showId ? (
              <TimelineRow
                key={`${row.showId}-${idx}`}
                showId={row.showId}
                date={row.date}
                venueName={row.venueName}
                venueCity={row.venueCity}
                isEncore={row.isEncore}
              />
            ) : null,
          )}
        </View>
      )}
    </CatalogSection>
  );

  return (
    <ScrollView
      contentContainerStyle={{
        paddingTop: insets.top + 8,
        paddingBottom: insets.bottom + 48,
      }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.column, wide ? styles.columnWide : null]}>
        <BackPill onPress={onBack} />
        {hero}
        {wide ? (
          <View style={styles.columns}>
            <View style={styles.mainColumn}>{timelineSection}</View>
            <View style={styles.sideColumn}>
              <CatalogSection title="Stats">{statGrid}</CatalogSection>
            </View>
          </View>
        ) : (
          <>
            {statGrid}
            {timelineSection}
          </>
        )}
      </View>
    </ScrollView>
  );
}

function TimelineRow({
  showId,
  date,
  venueName,
  venueCity,
  isEncore,
}: {
  showId: string;
  date: string;
  venueName: string;
  venueCity: string;
  isEncore: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();

  // Direct onPress + router.push instead of <Link asChild> — the asChild
  // wrapper was eating the inner row layout on react-native-web, making
  // the date column wrap below the body. The plain Pressable keeps the
  // flexDirection: 'row' intact on both native and web.
  return (
    <Pressable
      onPress={() => router.push(`/show/${showId}`)}
      accessibilityRole="link"
      accessibilityLabel={`Open show on ${formatLongDate(date)}`}
      style={({ pressed }) => [
        styles.timelineRow,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surface },
      ]}
    >
      <DateTile date={date} kind="concert" size="sm" />
      <View style={styles.timelineBody}>
        <Text style={[styles.timelineVenue, { color: colors.ink }]} numberOfLines={1}>
          {venueName}
        </Text>
        {venueCity ? (
          <Text style={[styles.timelineCity, { color: colors.muted }]} numberOfLines={1}>
            {venueCity}
          </Text>
        ) : null}
      </View>
      {isEncore ? (
        <View style={[styles.encoreChip, { backgroundColor: colors.accent }]}>
          <Text style={[styles.encoreChipLabel, { color: colors.accentText }]}>Encore</Text>
        </View>
      ) : null}
      <ChevronRight size={18} color={colors.faint} strokeWidth={2} />
    </Pressable>
  );
}

interface StatProps {
  label: string;
  value: string;
  sub?: string | null;
  emphasize?: boolean;
}

function Stat({
  label,
  value,
  sub,
  emphasize,
  width,
}: StatProps & { width: number }): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      style={[styles.stat, { backgroundColor: colors.surface }, width > 0 ? { width } : null]}
      accessible
      accessibilityLabel={[label, value, sub].filter(Boolean).join(', ')}
    >
      <Text style={[styles.statLabel, { color: colors.muted }]}>{label}</Text>
      <Text
        style={[styles.statValue, { color: emphasize ? colors.accentStrong : colors.ink }]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
      {sub ? (
        <Text style={[styles.statSub, { color: colors.muted }]} numberOfLines={2}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stateWrap: {
    flex: 1,
    paddingHorizontal: 16,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  column: {
    width: '100%',
    maxWidth: DETAIL_SINGLE_COLUMN_MAX,
    alignSelf: 'center',
    paddingHorizontal: 16,
    gap: 20,
  },
  columnWide: {
    maxWidth: undefined,
    paddingHorizontal: 32,
  },
  hero: {
    gap: 8,
  },
  eyebrow: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  title: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
  titleWide: {
    ...TYPE_RAMP.heroTitle,
    letterSpacing: TYPE_RAMP.heroTitle.fontSize * -0.035,
  },
  performerLink: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 44,
  },
  performerName: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: STAT_GAP,
  },
  stat: {
    borderRadius: RADII.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 2,
    minWidth: 0,
  },
  statLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  statValue: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
    fontVariant: ['tabular-nums'],
  },
  statSub: {
    ...TYPE_RAMP.bodySmall,
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 32,
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
  },
  sideColumn: {
    width: DETAIL_SIDE_COLUMN_WIDTH,
  },
  empty: {
    ...TYPE_RAMP.bodySmall,
  },
  timeline: {
    gap: LIST_ROW_GAP,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: RADII.md,
  },
  timelineBody: {
    flex: 1,
    minWidth: 0,
  },
  timelineVenue: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
  timelineCity: {
    ...TYPE_RAMP.bodySmall,
  },
  encoreChip: {
    borderRadius: RADII.pill,
    paddingVertical: 3,
    paddingHorizontal: 10,
  },
  encoreChipLabel: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.caption.fontSize,
    lineHeight: TYPE_RAMP.caption.lineHeight,
  },
});
