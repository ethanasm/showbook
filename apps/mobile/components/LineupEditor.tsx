/**
 * LineupEditor — multi-row performer / lineup picker used by the
 * add/edit show form for every kind.
 *
 * Per-row layout (Datebook: a filled row, one icon button):
 *   [drag handle] [name or typeahead] [Headliner|Support: festival] [More]
 *                 [as character: theatre]
 *
 * The More button opens the row's sheet: change, move up / down, remove
 * (`lib/lineup-actions`). Move up / down also reorder where drag can't.
 *
 * The component is kind-aware purely to render the right trailing
 * controls — the underlying `PerformerRow` carries both
 * `characterName` and `tier` at all times so switching kinds preserves
 * the user's data (only the active kind's projection is sent on save;
 * see `lib/showForm.ts`).
 *
 * Drag reordering is powered by `react-native-draggable-flatlist`'s
 * `NestableDraggableFlatList`, so the caller's outer scroll container
 * must be a `NestableScrollContainer` for drag to work. On `web` the
 * draggable lib's gesture pipeline isn't reliable, so we fall back to
 * a static `View` map; reorder still works on iOS / Android (the
 * shipped platforms).
 */

import React from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Image,
  StyleSheet,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { GripVertical, Image as ImageIcon, Plus } from 'lucide-react-native';
import NestableDraggableFlatListImport, {
  type RenderItemParams,
} from 'react-native-draggable-flatlist';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { lineupRowActions, lineupRowLabel, moveLineupRow, type LineupRowAction } from '@/lib/lineup-actions';
import { showActionBodyHeight } from '@/lib/show-action-sheet';
import { trpc } from '@/lib/trpc';
import { useDebouncedValue } from '@showbook/shared/hooks';
import { InputMaxLength } from '@showbook/shared';
import { hapticSelection } from '@/lib/haptics';
import { ArtistTypeahead, type ArtistSuggestion } from './ArtistTypeahead';
import { FormField } from './FormField';
import { Sheet } from './Sheet';
import { MoreButton } from './design-system/MoreButton';
import type { PerformerRow, ShowFormKind } from '@/lib/showForm';

// react-native-draggable-flatlist's CJS interop sometimes resolves the
// default export under `.default`; both Metro and TS-node paths land
// here, so prefer the typed-named export when present.
const NestableDraggableFlatList =
  (NestableDraggableFlatListImport as unknown as {
    NestableDraggableFlatList?: typeof NestableDraggableFlatListImport;
  }).NestableDraggableFlatList ?? NestableDraggableFlatListImport;

export interface LineupEditorProps {
  rows: PerformerRow[];
  onChange: (next: PerformerRow[]) => void;
  kind: ShowFormKind;
  /**
   * A second button beside "Add …", e.g. "From a poster" on a festival.
   * The form owns what it opens.
   */
  secondaryAction?: LineupSecondaryAction;
  testID?: string;
}

export interface LineupSecondaryAction {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
}

let _idCounter = 0;
export function newPerformerRowId(): string {
  _idCounter += 1;
  return `lr-${Date.now().toString(36)}-${_idCounter}`;
}

function defaultTierForKind(kind: ShowFormKind): 'support' {
  // New rows always start as 'support'. Festival users can tap to
  // promote to headliner — non-festival kinds don't surface tier.
  void kind;
  return 'support';
}

export function LineupEditor({
  rows,
  onChange,
  kind,
  secondaryAction,
  testID,
}: LineupEditorProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  // Track which row is being edited via typeahead so we only fetch
  // suggestions for the focused row. Suggestions are fetched lazily.
  const [activeRowId, setActiveRowId] = React.useState<string | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');
  const debouncedQuery = useDebouncedValue(searchQuery, 250);

  const localSearchQuery = trpc.performers.search.useQuery(
    { query: debouncedQuery },
    { enabled: debouncedQuery.trim().length > 0, staleTime: 60_000 },
  );
  // For theatre the kind routes searchExternal to Wikidata (cast members
  // have no Ticketmaster page); every other kind keeps the TM search.
  const externalSearchQuery = trpc.performers.searchExternal.useQuery(
    { query: debouncedQuery, kind },
    { enabled: debouncedQuery.trim().length > 0, staleTime: 60_000 },
  );

  const suggestions = React.useMemo<ArtistSuggestion[]>(() => {
    if (debouncedQuery.trim().length === 0) return [];
    const out: ArtistSuggestion[] = [];
    const seen = new Set<string>();
    const dedupKey = (name: string, tmId?: string | null) =>
      `${(tmId ?? '').toLowerCase()}|${name.toLowerCase()}`;

    for (const local of localSearchQuery.data ?? []) {
      const key = dedupKey(local.name, local.ticketmasterAttractionId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key: `local:${local.id}`,
        name: local.name,
        imageUrl: local.imageUrl ?? null,
        tmAttractionId: local.ticketmasterAttractionId ?? null,
        musicbrainzId: local.musicbrainzId ?? null,
        source: 'Followed / library',
      });
    }
    for (const ext of externalSearchQuery.data ?? []) {
      const extId = ext.wikidataQid ?? ext.tmAttractionId;
      const key = dedupKey(ext.name, extId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key: ext.wikidataQid ? `wd:${ext.wikidataQid}` : `tm:${ext.tmAttractionId}`,
        name: ext.name,
        imageUrl: ext.imageUrl ?? null,
        tmAttractionId: ext.tmAttractionId,
        wikidataQid: ext.wikidataQid ?? null,
        musicbrainzId: ext.musicbrainzId,
        subtitle: ext.subtitle ?? null,
        source: ext.wikidataQid ? 'Wikidata' : 'Ticketmaster',
      });
    }
    return out.slice(0, 8);
  }, [debouncedQuery, localSearchQuery.data, externalSearchQuery.data]);

  const loading = localSearchQuery.isFetching || externalSearchQuery.isFetching;

  const updateRow = React.useCallback(
    (id: string, patch: Partial<PerformerRow>) => {
      onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    },
    [rows, onChange],
  );

  const removeRow = React.useCallback(
    (id: string) => {
      void hapticSelection();
      onChange(rows.filter((r) => r.id !== id));
      if (activeRowId === id) {
        setActiveRowId(null);
        setSearchQuery('');
      }
    },
    [rows, onChange, activeRowId],
  );

  const addRow = React.useCallback(() => {
    void hapticSelection();
    const next: PerformerRow = {
      id: newPerformerRowId(),
      name: '',
      tier: defaultTierForKind(kind),
    };
    onChange([...rows, next]);
    setActiveRowId(next.id);
    setSearchQuery('');
  }, [rows, onChange, kind]);

  const selectArtist = React.useCallback(
    (rowId: string, artist: ArtistSuggestion) => {
      updateRow(rowId, {
        name: artist.name,
        tmAttractionId: artist.tmAttractionId ?? undefined,
        wikidataQid: artist.wikidataQid ?? undefined,
        musicbrainzId: artist.musicbrainzId ?? undefined,
        imageUrl: artist.imageUrl ?? undefined,
      });
      setActiveRowId(null);
      setSearchQuery('');
    },
    [updateRow],
  );

  const setTier = React.useCallback(
    (id: string, tier: 'headliner' | 'support') => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.tier === tier) return;
      void hapticSelection();
      updateRow(id, { tier });
    },
    [rows, updateRow],
  );

  // Row whose action sheet is open.
  const [menuRowId, setMenuRowId] = React.useState<string | null>(null);
  const menuIndex = menuRowId ? rows.findIndex((r) => r.id === menuRowId) : -1;
  const menuRow = menuIndex >= 0 ? rows[menuIndex] : undefined;
  const menuActions = menuRow ? lineupRowActions(menuRow, menuIndex, rows.length, kind) : [];

  const runAction = React.useCallback(
    (row: PerformerRow, action: LineupRowAction) => {
      setMenuRowId(null);
      if (action.id === 'remove') {
        removeRow(row.id);
      } else if (action.id === 'change') {
        setActiveRowId(row.id);
        setSearchQuery(row.name);
      } else {
        void hapticSelection();
        onChange(moveLineupRow(rows, row.id, action.id === 'up' ? -1 : 1));
      }
    },
    [removeRow, onChange, rows],
  );

  const renderRow = React.useCallback(
    (
      row: PerformerRow,
      params: { drag?: () => void; isActive?: boolean } = {},
    ): React.JSX.Element => {
      const isEditing = activeRowId === row.id;
      const drag = params.drag;
      const isActive = !!params.isActive;
      const showSelected = !isEditing && row.name.trim().length > 0;
      const rowLabel = lineupRowLabel(row, kind);
      return (
        <View
          style={[
            styles.rowWrap,
            { backgroundColor: isActive ? colors.surfaceHover : colors.surface },
          ]}
          testID={testID ? `${testID}-row-${row.id}` : undefined}
        >
          <View style={styles.rowMain}>
            {drag ? (
              <Pressable
                onLongPress={drag}
                delayLongPress={120}
                // 28pt box plus 8pt each side: a 44pt target around the 16pt grip.
                hitSlop={DRAG_HANDLE_HIT_SLOP}
                accessibilityRole="button"
                accessibilityLabel="Drag to reorder"
                style={({ pressed }) => [styles.dragHandle, pressed && { opacity: 0.6 }]}
              >
                <GripVertical size={16} color={colors.muted} strokeWidth={2} />
              </Pressable>
            ) : (
              <View style={styles.dragHandle}>
                <GripVertical size={16} color={colors.muted} strokeWidth={2} />
              </View>
            )}

            <View style={styles.rowInputWrap}>
              {showSelected ? (
                <Pressable
                  onPress={() => {
                    setActiveRowId(row.id);
                    setSearchQuery(row.name);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Change ${row.name}`}
                  style={({ pressed }) => [styles.selected, pressed && { opacity: 0.7 }]}
                >
                  {row.imageUrl ? (
                    <Image source={{ uri: row.imageUrl }} style={styles.chipThumb} />
                  ) : null}
                  <Text style={[styles.chipName, { color: colors.ink }]} numberOfLines={1}>
                    {row.name}
                  </Text>
                  {row.tmAttractionId ? (
                    <Text style={[styles.chipMeta, { color: colors.muted }]}>TM</Text>
                  ) : null}
                </Pressable>
              ) : (
                <ArtistTypeahead
                  value={isEditing ? searchQuery : row.name}
                  onChange={(text) => {
                    setActiveRowId(row.id);
                    setSearchQuery(text);
                    updateRow(row.id, {
                      name: text,
                      // User is typing freely — drop any previously
                      // selected external id so we don't persist a
                      // mismatched name/ID pair.
                      tmAttractionId: undefined,
                      wikidataQid: undefined,
                      musicbrainzId: undefined,
                      imageUrl: undefined,
                    });
                  }}
                  onSelect={(artist) => selectArtist(row.id, artist)}
                  onSearch={() => undefined}
                  suggestions={isEditing ? suggestions : []}
                  loading={isEditing && loading}
                  placeholder={
                    kind === 'theatre'
                      ? 'Cast member name'
                      : kind === 'festival'
                        ? 'Artist on the lineup'
                        : 'Artist or comedian'
                  }
                  autoFocus={isEditing && row.name.trim().length === 0}
                  maxLength={InputMaxLength.performerName}
                  testID={testID ? `${testID}-input-${row.id}` : undefined}
                />
              )}
            </View>

            {kind === 'festival' ? (
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel={`Role for ${rowLabel}`}
                style={[styles.roleTrack, { backgroundColor: colors.bg }]}
                testID={testID ? `${testID}-tier-${row.id}` : undefined}
              >
                {(['headliner', 'support'] as const).map((tier) => {
                  const on = (row.tier ?? 'support') === tier;
                  return (
                    <Pressable
                      key={tier}
                      onPress={() => setTier(row.id, tier)}
                      accessibilityRole="radio"
                      aria-checked={on}
                      accessibilityLabel={tier === 'headliner' ? 'Headliner' : 'Support'}
                      hitSlop={ROLE_HIT_SLOP}
                      style={[styles.roleSeg, on && { backgroundColor: colors.ink }]}
                    >
                      <Text style={[styles.roleText, { color: on ? colors.bg : colors.muted }]}>
                        {tier === 'headliner' ? 'Headliner' : 'Support'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <MoreButton
              label={rowLabel}
              onPress={() => setMenuRowId(row.id)}
              size="compact"
              testID={testID ? `${testID}-more-${row.id}` : undefined}
            />
          </View>

          {kind === 'theatre' ? (
            <View style={styles.characterRow}>
              <Text style={[styles.characterLabel, { color: colors.muted }]}>as</Text>
              <TextInput
                value={row.characterName ?? ''}
                onChangeText={(v) => updateRow(row.id, { characterName: v })}
                placeholder="Character / role (optional)"
                placeholderTextColor={colors.faint}
                maxLength={InputMaxLength.characterName}
                style={[styles.characterInput, { color: colors.ink, backgroundColor: colors.bg }]}
                testID={testID ? `${testID}-character-${row.id}` : undefined}
              />
            </View>
          ) : null}
        </View>
      );
    },
    [
      activeRowId,
      colors,
      kind,
      loading,
      searchQuery,
      selectArtist,
      setTier,
      suggestions,
      testID,
      updateRow,
    ],
  );

  // Section label adapts to the kind so users understand what the
  // rows represent ("Support acts" for concerts vs "Cast" for theatre).
  const labelByKind: Record<ShowFormKind, string> = {
    concert: 'Support acts',
    theatre: 'Cast',
    comedy: 'Openers / support',
    festival: 'Lineup',
  };

  const isWeb = Platform.OS === 'web';
  const addLabel =
    kind === 'theatre' ? 'Add cast member' : kind === 'festival' ? 'Add artist' : 'Add support act';

  return (
    <FormField label={labelByKind[kind]}>
      <View style={styles.listWrap} testID={testID}>
        {rows.length === 0 ? null : isWeb ? (
          rows.map((row) => (
            <React.Fragment key={row.id}>{renderRow(row)}</React.Fragment>
          ))
        ) : (
          <NestableDraggableFlatList<PerformerRow>
            data={rows}
            keyExtractor={(item) => item.id}
            renderItem={({ item, drag, isActive }: RenderItemParams<PerformerRow>) =>
              renderRow(item, { drag, isActive })
            }
            onDragEnd={({ data }) => {
              void hapticSelection();
              onChange(data);
            }}
            activationDistance={8}
          />
        )}

        <View style={styles.actions}>
          <Pressable
            onPress={addRow}
            accessibilityRole="button"
            accessibilityLabel={
              kind === 'theatre'
                ? 'Add cast member'
                : kind === 'festival'
                  ? 'Add artist to lineup'
                  : 'Add support act'
            }
            style={({ pressed }) => [
              styles.softBtn,
              { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
            ]}
            testID={testID ? `${testID}-add` : undefined}
          >
            <Plus size={18} color={colors.ink} strokeWidth={2} />
            <Text style={[styles.softBtnText, { color: colors.ink }]} numberOfLines={1}>
              {addLabel}
            </Text>
            {loading && activeRowId ? <ActivityIndicator size="small" color={colors.muted} /> : null}
          </Pressable>
          {secondaryAction ? (
            <Pressable
              onPress={secondaryAction.onPress}
              accessibilityRole="button"
              accessibilityLabel={secondaryAction.accessibilityLabel}
              style={({ pressed }) => [
                styles.softBtn,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
              testID={secondaryAction.testID}
            >
              <ImageIcon size={18} color={colors.ink} strokeWidth={1.8} />
              <Text style={[styles.softBtnText, { color: colors.ink }]} numberOfLines={1}>
                {secondaryAction.label}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <Sheet
        open={menuRow !== undefined}
        onClose={() => setMenuRowId(null)}
        fit
        estimatedContentHeight={SHEET_TITLE_HEIGHT + showActionBodyHeight(menuActions.length)}
        bodyStyle={styles.sheetBody}
      >
        {menuRow ? (
          <View testID={testID ? `${testID}-row-sheet` : undefined}>
            <Text style={[styles.sheetTitle, { color: colors.ink }]} numberOfLines={1}>
              {lineupRowLabel(menuRow, kind)}
            </Text>
            {menuActions.map((action) => (
              <Pressable
                key={action.id}
                onPress={() => runAction(menuRow, action)}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                testID={
                  testID && action.id === 'remove' ? `${testID}-remove-${menuRow.id}` : undefined
                }
                style={({ pressed }) => [
                  styles.sheetRow,
                  { borderBottomColor: colors.rule },
                  pressed && { backgroundColor: colors.surfaceRaised },
                ]}
              >
                <Text
                  style={[
                    styles.sheetRowText,
                    { color: action.destructive ? colors.danger : colors.ink },
                  ]}
                >
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Sheet>
    </FormField>
  );
}

// 32pt segments + 6pt slop above and below reach a 44pt target.
const ROLE_HIT_SLOP = { top: 6, bottom: 6 } as const;
// Estimate only: the sheet measures the real body (`fit`).
const SHEET_TITLE_HEIGHT = 36;

const DRAG_HANDLE_HIT_SLOP = { top: 4, bottom: 4, left: 8, right: 8 };

const styles = StyleSheet.create({
  listWrap: {
    gap: 8,
  },
  // Datebook lineup row: filled `surface`, radius sm, no outline.
  rowWrap: {
    borderRadius: RADII.sm,
    paddingVertical: 4,
    paddingLeft: 8,
    paddingRight: 4,
    gap: 4,
  },
  rowMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  dragHandle: {
    // Fills the row's height (at least 44pt) so the grip is tall enough to
    // grab; the width plus DRAG_HANDLE_HIT_SLOP makes it 44 wide.
    width: 28,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowInputWrap: {
    flex: 1,
    minWidth: 0,
  },
  selected: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
  },
  chipThumb: {
    width: 28,
    height: 28,
    borderRadius: RADII.xs,
  },
  chipName: {
    flex: 1,
    fontFamily: 'Geist Sans 700',
    fontSize: 15,
  },
  chipMeta: {
    fontFamily: 'Geist Sans 600',
    fontSize: 12,
  },
  roleTrack: {
    flexDirection: 'row',
    borderRadius: RADII.pill,
    padding: 3,
    gap: 2,
  },
  roleSeg: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleText: {
    fontFamily: 'Geist Sans 600',
    fontSize: 12,
  },
  characterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 26, // under the name column (drag handle + gap)
    marginRight: 4,
    marginBottom: 4,
  },
  characterLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 12,
  },
  characterInput: {
    flex: 1,
    minHeight: 40,
    fontFamily: 'Geist Sans 500',
    fontSize: 14,
    borderRadius: RADII.xs,
    paddingHorizontal: 12,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  softBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
  },
  softBtnText: {
    fontFamily: 'Geist Sans 700',
    fontSize: 14,
    flexShrink: 1,
  },
  sheetBody: {
    paddingHorizontal: 12,
  },
  sheetTitle: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.body.fontSize,
    minHeight: SHEET_TITLE_HEIGHT,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  sheetRow: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetRowText: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.body.fontSize,
  },
});
