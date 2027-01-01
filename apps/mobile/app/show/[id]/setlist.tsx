/**
 * Setlist composer.
 *
 * The user picks a performer (auto-selected when the show has just one),
 * then types tracks. Drag-to-reorder is wired via
 * `react-native-draggable-flatlist`. An "Encore" toggle on each row
 * splits the list into a main set + encore section. When setlist.fm
 * has a setlist for this performer + date, a borrow banner offers to
 * import it as a starting point.
 *
 * Persistence: the canonical mutation is `shows.setSetlist` which
 * upserts the per-performer entry. We post through the optimistic
 * runner so the row updates locally before the network call.
 */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Plus,
  ListMusic,
  Sparkles,
} from '@/lib/icons';
import DraggableFlatList, {
  type RenderItemParams,
} from 'react-native-draggable-flatlist';
import { useQueryClient } from '@tanstack/react-query';
import type {
  PerformerSetlist,
  SetlistSection,
} from '@showbook/shared';

import { EditorHeader, SavePill } from '../../../components/show-tabs/EditorHeader';
import { ContentColumn } from '../../../components/design-system/ContentColumn';
import { useContentColumnStyle } from '@/lib/responsive';
import { SetlistRow } from '../../../components/SetlistRow';
import { EmptyState } from '../../../components/EmptyState';
import { useBannerOffset } from '@/components/BannerLayout';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { queuedMessage, saveOrQueue, saveTogether } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache';

interface ShowDetailLike {
  id: string;
  date: string | null;
  setlists: Record<string, PerformerSetlist> | null;
  showPerformers: {
    role: 'headliner' | 'support' | 'cast';
    sortOrder: number;
    performer: { id: string; name: string };
  }[];
}

interface DraftTrack {
  key: string;
  title: string;
  isEncore: boolean;
}

const NO_TRACKS: DraftTrack[] = [];

let _trackId = 0;
function newTrackKey(): string {
  _trackId += 1;
  return `t-${Date.now().toString(36)}-${_trackId}`;
}

function flattenSetlist(s: PerformerSetlist | undefined | null): DraftTrack[] {
  if (!s) return [];
  const out: DraftTrack[] = [];
  for (const section of s.sections) {
    for (const song of section.songs) {
      out.push({
        key: newTrackKey(),
        title: song.title,
        isEncore: section.kind === 'encore',
      });
    }
  }
  return out;
}

function tracksToSetlist(tracks: DraftTrack[]): PerformerSetlist {
  const main: SetlistSection = { kind: 'set', songs: [] };
  const encore: SetlistSection = { kind: 'encore', songs: [] };
  for (const t of tracks) {
    const title = t.title.trim();
    if (!title) continue;
    (t.isEncore ? encore : main).songs.push({ title });
  }
  const sections: SetlistSection[] = [];
  if (main.songs.length > 0) sections.push(main);
  if (encore.songs.length > 0) sections.push(encore);
  return { sections };
}

export default function SetlistComposerScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const bannerOffset = useBannerOffset();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; performerId?: string }>();
  const showId = typeof params.id === 'string' ? params.id : '';
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  const detailQuery = trpc.shows.detail.useQuery({ showId }, { enabled: showId.length > 0 });
  const detail = detailQuery.data as ShowDetailLike | undefined;

  const performers = React.useMemo(() => {
    if (!detail) return [];
    return [...detail.showPerformers]
      .filter((sp) => sp.role !== 'cast')
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [detail]);

  const [activePerformerId, setActivePerformerId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!activePerformerId && performers.length > 0) {
      const requested =
        typeof params.performerId === 'string' ? params.performerId : null;
      const match = requested && performers.find((p) => p.performer.id === requested);
      setActivePerformerId(match ? match.performer.id : performers[0]!.performer.id);
    }
  }, [activePerformerId, performers, params.performerId]);

  // One draft per artist, so looking at another artist keeps unsaved songs.
  // `edited` is what Save sends.
  const [drafts, setDrafts] = React.useState<Record<string, DraftTrack[]>>({});
  const [edited, setEdited] = React.useState<ReadonlySet<string>>(new Set());
  React.useEffect(() => {
    if (!detail || !activePerformerId) return;
    setDrafts((prev) =>
      prev[activePerformerId]
        ? prev
        : { ...prev, [activePerformerId]: flattenSetlist(detail.setlists?.[activePerformerId]) },
    );
  }, [detail, activePerformerId]);
  const tracks = (activePerformerId && drafts[activePerformerId]) || NO_TRACKS;
  const setTracks = React.useCallback(
    (change: (prev: DraftTrack[]) => DraftTrack[]) => {
      if (!activePerformerId) return;
      setDrafts((prev) => ({
        ...prev,
        [activePerformerId]: change(prev[activePerformerId] ?? NO_TRACKS),
      }));
      setEdited((prev) => new Set(prev).add(activePerformerId));
    },
    [activePerformerId],
  );

  const activePerformerName = React.useMemo(() => {
    return performers.find((p) => p.performer.id === activePerformerId)?.performer.name ?? null;
  }, [performers, activePerformerId]);

  // Borrow-from-setlist.fm — only fire once we have a performer + date.
  const borrowQuery = trpc.enrichment.fetchSetlist.useQuery(
    {
      performerName: activePerformerName ?? '',
      date: detail?.date ?? '',
    },
    {
      enabled: Boolean(activePerformerName && detail?.date),
      staleTime: 60_000,
    },
  );
  const borrowSuggestion = borrowQuery.data?.setlist ?? null;
  const canBorrow = Boolean(borrowSuggestion) && tracks.every((t) => !t.title.trim());

  const addTrack = React.useCallback((isEncore = false) => {
    setTracks((prev) => [
      ...prev,
      { key: newTrackKey(), title: '', isEncore },
    ]);
  }, [setTracks]);

  const updateTrack = React.useCallback((key: string, patch: Partial<DraftTrack>) => {
    setTracks((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  }, [setTracks]);

  const removeTrack = React.useCallback((key: string) => {
    setTracks((prev) => prev.filter((t) => t.key !== key));
  }, [setTracks]);

  const borrow = React.useCallback(() => {
    if (!borrowSuggestion) return;
    setTracks(() => flattenSetlist(borrowSuggestion));
    showToast({ kind: 'success', text: 'Borrowed from setlist.fm' });
  }, [borrowSuggestion, setTracks, showToast]);

  const [saving, setSaving] = React.useState(false);

  const saveOne = React.useCallback(
    (performerId: string, setlist: PerformerSetlist) => {
      const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
      return saveOrQueue({
        mutation: 'shows.setSetlist',
        input: { showId, performerId, setlist },
        outbox: getCacheOutbox(),
        call: (i) => utils.client.shows.setSetlist.mutate(i),
        optimistic: {
          snapshot: () => queryClient.getQueryData(detailKey),
          apply: () => {
            queryClient.setQueryData(detailKey, (prev: unknown) => {
              if (!prev || typeof prev !== 'object') return prev;
              const next = { ...(prev as { setlists?: Record<string, PerformerSetlist> | null }) };
              const setlists = { ...(next.setlists ?? {}) };
              if (setlist.sections.length === 0) delete setlists[performerId];
              else setlists[performerId] = setlist;
              next.setlists = Object.keys(setlists).length > 0 ? setlists : null;
              return next;
            });
          },
          rollback: (snap) => queryClient.setQueryData(detailKey, snap),
        },
        reconcile: () => {
          void utils.shows.detail.invalidate({ showId });
        },
      });
    },
    [utils, queryClient, showId],
  );

  const save = React.useCallback(async () => {
    setSaving(true);
    try {
      const { done, queued, failed } = await saveTogether([...edited], (performerId) =>
        saveOne(performerId, tracksToSetlist(drafts[performerId] ?? [])),
      );
      // So a retry after a refusal sends only what is left.
      setEdited((prev) => new Set([...prev].filter((id) => !done.includes(id))));
      if (failed) {
        // Two refusals put back each other's change on screen.
        void utils.shows.detail.invalidate({ showId });
        throw failed.err;
      }
      showToast({ kind: 'success', text: queued ? queuedMessage(queued) : 'Setlist saved' });
      router.back();
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, "Couldn't save the setlist") });
    } finally {
      setSaving(false);
    }
  }, [edited, drafts, saveOne, showToast, router, utils, showId]);

  // Track ordering: main set rows come first, then the encore divider, then
  // encore rows. Re-derive the sections from the resulting `isEncore` order
  // on save. Hooks have to live above the early returns below.
  const listColumn = useContentColumnStyle('form');
  const orderedTracks = React.useMemo(() => {
    const main = tracks.filter((t) => !t.isEncore);
    const enc = tracks.filter((t) => t.isEncore);
    return [...main, ...enc];
  }, [tracks]);

  if (!detail) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        <EditorHeader title="Setlist" onBack={() => router.back()} />
        <View style={styles.center}>
          <ActivityIndicator color={colors.muted} />
        </View>
      </View>
    );
  }

  if (performers.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        <EditorHeader title="Setlist" onBack={() => router.back()} />
        <EmptyState
          icon={<ListMusic size={36} color={colors.faint} strokeWidth={1.5} />}
          title="No performers yet"
          subtitle="Add a headliner from Edit before composing a setlist."
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={bannerOffset}
        style={{ flex: 1 }}
      >
      <EditorHeader
        title="Setlist"
        subtitle={activePerformerName}
        onBack={() => router.back()}
        right={<SavePill onPress={() => void save()} saving={saving} />}
      />

      {performers.length > 1 ? (
        <ContentColumn kind="form" style={styles.performerStrip}>
          {performers.map((p) => {
            const active = p.performer.id === activePerformerId;
            return (
              <Pressable
                key={p.performer.id}
                onPress={() => setActivePerformerId(p.performer.id)}
                style={[
                  styles.performerChip,
                  {
                    backgroundColor: active ? colors.ink : colors.surfaceRaised,
                  },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.performerChipLabel,
                    { color: active ? colors.bg : colors.ink },
                  ]}
                  numberOfLines={1}
                >
                  {p.performer.name}
                </Text>
              </Pressable>
            );
          })}
        </ContentColumn>
      ) : null}

      {canBorrow ? (
        <ContentColumn kind="form">
        <View
          style={[
            styles.borrowBanner,
            { backgroundColor: colors.surface },
          ]}
        >
          <Text style={[styles.borrowText, { color: colors.muted }]} numberOfLines={2}>
            setlist.fm has a setlist for this date — borrow as a starting point?
          </Text>
          <Pressable
            onPress={borrow}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Borrow setlist"
          >
            <Text style={[styles.borrowAction, { color: colors.accentStrong }]}>
              Borrow
            </Text>
          </Pressable>
        </View>
        </ContentColumn>
      ) : null}

        <DraggableFlatList<DraftTrack>
          data={orderedTracks}
          keyExtractor={(item) => item.key}
          contentContainerStyle={[listColumn, styles.listContent]}
          ListHeaderComponent={
            <ContentColumn kind="form">
              <SectionLabel
                icon={<ListMusic size={16} color={colors.muted} strokeWidth={2.2} />}
                label="Main set"
              />
            </ContentColumn>
          }
          renderItem={({ item, drag, isActive, getIndex }: RenderItemParams<DraftTrack>) => {
            const idx = getIndex() ?? 0;
            const prev = orderedTracks[idx - 1];
            const showEncoreDivider = item.isEncore && (!prev || !prev.isEncore);
            const numberWithinSection = item.isEncore
              ? orderedTracks.slice(0, idx).filter((t) => t.isEncore).length + 1
              : idx + 1;
            return (
              <View
                style={[
                  isActive && { opacity: 0.85, backgroundColor: colors.surfaceRaised },
                ]}
              >
                {showEncoreDivider ? (
                  <SectionLabel
                    icon={<Sparkles size={16} color={colors.accentStrong} strokeWidth={2.2} />}
                    label="Encore"
                    accent
                  />
                ) : null}
                <SetlistRow
                  trackNumber={numberWithinSection}
                  title={item.title}
                  isEncore={item.isEncore}
                  editable
                  onChangeTitle={(next) => updateTrack(item.key, { title: next })}
                  onLongPress={drag}
                  onRemove={() => removeTrack(item.key)}
                  testID={`setlist-row-${item.key}`}
                />
              </View>
            );
          }}
          onDragEnd={({ data }) => {
            void hapticSelection();
            setTracks(() => data);
          }}
          ListFooterComponent={
            <View style={styles.footer}>
              <Pressable
                onPress={() => addTrack(false)}
                style={[styles.addBtn, { backgroundColor: colors.surfaceRaised }]}
                accessibilityRole="button"
                accessibilityLabel="Add track"
              >
                <Plus size={16} color={colors.ink} strokeWidth={2.2} />
                <Text style={[styles.addBtnText, { color: colors.ink }]}>
                  Add track
                </Text>
              </Pressable>
              <Pressable
                onPress={() => addTrack(true)}
                style={[styles.addBtn, { backgroundColor: colors.surfaceRaised }]}
                accessibilityRole="button"
                accessibilityLabel="Add encore track"
              >
                <Sparkles size={16} color={colors.accentStrong} strokeWidth={2.2} />
                <Text style={[styles.addBtnText, { color: colors.accentStrong }]}>
                  Add encore track
                </Text>
              </Pressable>
            </View>
          }
        />
      </KeyboardAvoidingView>
    </View>
  );
}

function SectionLabel({
  icon,
  label,
  accent = false,
}: {
  icon: React.ReactNode;
  label: string;
  accent?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <View style={styles.sectionLabel}>
      {icon}
      <Text
        style={[
          styles.sectionLabelText,
          { color: accent ? tokens.colors.accentStrong : tokens.colors.ink },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingBottom: 120,
  },
  performerStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  performerChip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
  },
  performerChipLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  borrowBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: RADII.lg,
  },
  borrowText: {
    flex: 1,
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 18,
  },
  borrowAction: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    paddingVertical: 12,
  },
  sectionLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
  },
  sectionLabelText: {
    fontFamily: 'Figtree 800',
    fontSize: 16,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 8,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    justifyContent: 'center',
  },
  addBtnText: {
    fontFamily: 'Figtree 600',
    fontSize: 16,
  },
});
