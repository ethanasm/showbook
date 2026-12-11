"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, GripVertical, Pencil, Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import "./add.css";
import type {
  FestivalArtistTier,
  FestivalLineupFlow,
  FestivalLineupRow,
  FestivalLineupTmMatch,
} from "./useFestivalLineup";

interface FestivalLineupPickerProps {
  flow: FestivalLineupFlow;
  /** Footer button label. Form mode says "Add to show"; chat mode says "Save festival". */
  submitLabel: string;
  /** Compact mode shrinks the list height — used inside the modal. */
  compact?: boolean;
}

const FILTER_SELECTOR = 'input[aria-label="Filter artists"]';

export function FestivalLineupPicker({
  flow,
  submitLabel,
  compact,
}: FestivalLineupPickerProps) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const trimmed = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!trimmed) return flow.rows;
    return flow.rows.filter((r) => r.name.toLowerCase().includes(trimmed));
  }, [flow.rows, trimmed]);

  // Clear, Select all, Deselect all and the inline artist search all
  // unmount the control that has focus. Focus would fall to <body>,
  // outside the modal, where its Escape and Tab handling can't see it.
  // Each of those actions names where focus goes next; the effect moves
  // it there once the new DOM is in.
  const rootRef = useRef<HTMLDivElement>(null);
  const [refocus, setRefocus] = useState<
    { selector: string } | { rowId: string } | null
  >(null);
  useEffect(() => {
    if (!refocus) return;
    const root = rootRef.current;
    if (!root) return;
    let target: HTMLElement | null = null;
    if ("selector" in refocus) {
      target = root.querySelector<HTMLElement>(refocus.selector);
    } else {
      const row = Array.from(
        root.querySelectorAll<HTMLElement>("[data-row-id]"),
      ).find((el) => el.dataset.rowId === refocus.rowId);
      target = row?.querySelector<HTMLElement>(".flp-row__actions button") ?? null;
    }
    (target ?? root.querySelector<HTMLElement>(FILTER_SELECTOR) ?? root).focus();
    setRefocus(null);
  }, [refocus]);

  const isSubmitting = flow.phase === "submitting";
  const filtering = trimmed.length > 0;

  // Native HTML5 drag-and-drop state. We only enable drag when no filter
  // is active — reordering a filtered list to a hidden position would
  // confuse users.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) {
      setDragId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = flow.rows.findIndex((r) => r.id === dragId);
    const toIdx = flow.rows.findIndex((r) => r.id === targetId);
    if (fromIdx < 0 || toIdx < 0) {
      setDragId(null);
      setDragOverId(null);
      return;
    }
    const next = flow.rows.slice();
    const [moved] = next.splice(fromIdx, 1);
    if (moved) next.splice(toIdx, 0, moved);
    flow.reorder(next);
    setDragId(null);
    setDragOverId(null);
  };

  return (
    <div className="flp" ref={rootRef} tabIndex={-1}>
      {/* Filter */}
      <div className="add-in">
        <Search aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter artists..."
          aria-label="Filter artists"
          className="add-in__control"
        />
        {query && (
          <Button
            variant="soft"
            size="sm"
            onClick={() => {
              setQuery("");
              setRefocus({ selector: FILTER_SELECTOR });
            }}
            aria-label="Clear filter"
          >
            Clear
          </Button>
        )}
      </div>

      {/* Stats and bulk actions */}
      <div className="flp__bar">
        <div className="flp__stats">
          <span className="flp__stat--accent">
            <b>{flow.counts.headliners}</b> headliners
          </span>
          <span>
            <b>{flow.counts.support}</b> support
          </span>
          <span>
            <b>{flow.counts.unselected}</b> not selected
          </span>
          {flow.isMatching && <span>matching…</span>}
        </div>
        {flow.rows.length > 0 && (
          <div className="flp__bulk">
            {flow.selected.size < flow.rows.length && (
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  flow.selectAll();
                  setRefocus({ selector: '[aria-label="Deselect all artists"]' });
                }}
                aria-label="Select all artists"
              >
                Select all
              </Button>
            )}
            {flow.selected.size > 0 && (
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  flow.deselectAll();
                  setRefocus({ selector: '[aria-label="Select all artists"]' });
                }}
                aria-label="Deselect all artists"
              >
                Deselect all
              </Button>
            )}
          </div>
        )}
      </div>

      {/* List */}
      <div className={`flp__list${compact ? " flp__list--compact" : ""}`}>
        {filtered.length === 0 && (
          <div className="flp__empty">
            {trimmed
              ? "No artists match your filter."
              : "Couldn't read a lineup. Try another file or add artists manually."}
          </div>
        )}
        {filtered.map((row) => (
          <LineupRow
            key={row.id}
            row={row}
            checked={flow.selected.has(row.id)}
            tier={flow.tierFor(row)}
            onToggle={() => flow.toggle(row.id)}
            onSetTier={(t) => flow.setTier(row.id, t)}
            editing={editingId === row.id}
            onStartEdit={() => setEditingId(row.id)}
            onCancelEdit={() => {
              setEditingId(null);
              setRefocus({ rowId: row.id });
            }}
            onPickArtist={(name, tmMatch) => {
              flow.setRowName(row.id, name, tmMatch ?? null);
              setEditingId(null);
              setRefocus({ rowId: row.id });
            }}
            draggable={!filtering}
            isDragging={dragId === row.id}
            isDragTarget={dragOverId === row.id && dragId !== row.id}
            onDragStart={() => setDragId(row.id)}
            onDragEnd={() => {
              setDragId(null);
              setDragOverId(null);
            }}
            onDragOver={() => setDragOverId(row.id)}
            onDrop={() => handleDrop(row.id)}
          />
        ))}
      </div>

      {/* Footer */}
      <div className="flp__foot">
        <span className="flp__selected" aria-live="polite">
          {flow.selected.size > 0 ? (
            <>
              <b>{flow.selected.size}</b> selected
            </>
          ) : (
            "None selected"
          )}
        </span>
        {flow.error && <p className="add-error" role="alert">{flow.error}</p>}
        <Button
          variant="accent"
          onClick={flow.submit}
          disabled={flow.selected.size === 0 || isSubmitting}
        >
          {isSubmitting ? "Saving…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}

function LineupRow({
  row,
  checked,
  tier,
  onToggle,
  onSetTier,
  editing,
  onStartEdit,
  onCancelEdit,
  onPickArtist,
  draggable,
  isDragging,
  isDragTarget,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  row: FestivalLineupRow;
  checked: boolean;
  tier: FestivalArtistTier;
  onToggle: () => void;
  onSetTier: (tier: FestivalArtistTier) => void;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onPickArtist: (name: string, tmMatch: FestivalLineupTmMatch | null) => void;
  draggable: boolean;
  isDragging: boolean;
  isDragTarget: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: () => void;
  onDrop: () => void;
}) {
  const cls = [
    "flp-row",
    checked ? "" : "flp-row--off",
    isDragging ? "flp-row--dragging" : "",
    isDragTarget ? "flp-row--target" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      className={cls}
      data-testid="festival-lineup-row"
      data-row-id={row.id}
      draggable={draggable && !editing}
      onDragStart={(e) => {
        // Required for Firefox to actually start the drag.
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", row.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => {
        if (!draggable) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOver();
      }}
      onDrop={(e) => {
        if (!draggable) return;
        e.preventDefault();
        onDrop();
      }}
      onClick={(e) => {
        // A click anywhere on the row toggles it, except on its controls
        // and the edit panel.
        if (editing) return;
        const target = e.target as HTMLElement;
        if (target.closest('[data-no-toggle="1"]')) return;
        onToggle();
      }}
    >
      <div className="flp-row__main">
        {draggable && (
          <span
            data-no-toggle="1"
            className="flp-row__grip"
            aria-hidden="true"
            title="Drag to reorder"
          >
            <GripVertical size={16} />
          </span>
        )}
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={`Select ${row.name}`}
          className="flp-row__check"
          data-no-toggle="1"
          onClick={onToggle}
        >
          <span className="flp-row__box" aria-hidden="true">
            {checked && <Check size={14} strokeWidth={3} />}
          </span>
        </button>
        {row.tmMatch?.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={row.tmMatch.imageUrl}
            alt=""
            width={36}
            height={36}
            className="flp-row__img"
          />
        ) : (
          <span className="flp-row__img" aria-hidden="true" />
        )}
        <div className="flp-row__name-wrap">
          <div className="flp-row__name">{row.name}</div>
          {row.tmMatch === null && <div className="flp-row__sub">no tm match</div>}
        </div>
        <div className="flp-row__actions" data-no-toggle="1">
          <Button
            variant="soft"
            size="sm"
            icon={<Pencil size={14} aria-hidden="true" />}
            onClick={(e) => {
              e.stopPropagation();
              if (editing) onCancelEdit();
              else onStartEdit();
            }}
            aria-label={editing ? "Cancel edit" : `Edit ${row.name}`}
            title={editing ? "Cancel edit" : "Edit name"}
          >
            {editing ? "Close" : "Edit"}
          </Button>
          <TierToggle
            name={row.name}
            tier={tier}
            disabled={!checked}
            onChange={(t) => onSetTier(t)}
          />
        </div>
      </div>
      {editing && (
        <div data-no-toggle="1" onClick={(e) => e.stopPropagation()}>
          <ArtistSearchInline
            initialQuery={row.name}
            onPick={onPickArtist}
            onCancel={onCancelEdit}
          />
        </div>
      )}
    </div>
  );
}

function ArtistSearchInline({
  initialQuery,
  onPick,
  onCancel,
}: {
  initialQuery: string;
  onPick: (name: string, tmMatch: FestivalLineupTmMatch | null) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [debounced, setDebounced] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  const enabled = debounced.trim().length >= 2;
  const localQuery = trpc.performers.search.useQuery(
    { query: debounced },
    { enabled, staleTime: 60_000 },
  );
  const tmQuery = trpc.performers.searchExternal.useQuery(
    { query: debounced },
    { enabled, staleTime: 60_000 },
  );

  type Suggestion = {
    key: string;
    name: string;
    imageUrl: string | null;
    tmAttractionId: string | null;
    musicbrainzId: string | null;
    source: "local" | "tm";
  };
  const suggestions: Suggestion[] = useMemo(() => {
    if (!enabled) return [];
    const out: Suggestion[] = [];
    const seen = new Set<string>();
    const dedupKey = (name: string, tmId?: string | null) =>
      `${(tmId ?? "").toLowerCase()}|${name.toLowerCase()}`;
    for (const l of localQuery.data ?? []) {
      const key = dedupKey(l.name, l.ticketmasterAttractionId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key: `local:${l.id}`,
        name: l.name,
        imageUrl: l.imageUrl ?? null,
        tmAttractionId: l.ticketmasterAttractionId ?? null,
        musicbrainzId: l.musicbrainzId ?? null,
        source: "local",
      });
    }
    for (const t of tmQuery.data ?? []) {
      const key = dedupKey(t.name, t.tmAttractionId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key: `tm:${t.tmAttractionId}`,
        name: t.name,
        imageUrl: t.imageUrl ?? null,
        tmAttractionId: t.tmAttractionId,
        musicbrainzId: t.musicbrainzId,
        source: "tm",
      });
    }
    return out.slice(0, 8);
  }, [enabled, localQuery.data, tmQuery.data]);

  const loading = localQuery.isFetching || tmQuery.isFetching;

  const pick = (s: Suggestion) => {
    const tmMatch: FestivalLineupTmMatch | null = s.tmAttractionId
      ? {
          tmAttractionId: s.tmAttractionId,
          name: s.name,
          imageUrl: s.imageUrl,
          musicbrainzId: s.musicbrainzId,
        }
      : null;
    onPick(s.name, tmMatch);
  };

  return (
    <div className="flp-search">
      <div className="add-in">
        <Search aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              // Close the inline search, not the whole modal.
              e.stopPropagation();
              onCancel();
            }
            if (e.key === "Enter") {
              const first = suggestions[0];
              if (first) pick(first);
              else if (query.trim()) onPick(query.trim(), null);
            }
          }}
          placeholder="Search artist name…"
          aria-label="Search artist name"
          className="add-in__control"
        />
        {query.trim().length > 0 && (
          <Button
            variant="soft"
            size="sm"
            onClick={() => onPick(query.trim(), null)}
            aria-label="Use typed name as-is"
            title="Use typed name as-is"
          >
            Use “{query.trim().length > 22 ? query.trim().slice(0, 22) + "…" : query.trim()}”
          </Button>
        )}
      </div>
      <div className="add-results" style={{ maxHeight: 240, overflowY: "auto" }}>
        {!enabled && (
          <div className="add-results__status">Type at least 2 characters…</div>
        )}
        {enabled && loading && suggestions.length === 0 && (
          <div className="add-results__status">Searching…</div>
        )}
        {enabled && !loading && suggestions.length === 0 && (
          <div className="add-results__status">
            No matches. Press Enter to keep the typed name.
          </div>
        )}
        {suggestions.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => pick(s)}
            className="add-result"
          >
            {s.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={s.imageUrl} alt="" width={28} height={28} className="add-result__img" />
            ) : (
              <span className="add-result__img" aria-hidden="true" />
            )}
            <span className="add-result__title" style={{ flex: 1 }}>{s.name}</span>
            <span className="add-result__sub">{s.source === "tm" ? "TM" : "LIBRARY"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function TierToggle({
  name,
  tier,
  disabled,
  onChange,
}: {
  name: string;
  tier: FestivalArtistTier;
  disabled?: boolean;
  onChange: (tier: FestivalArtistTier) => void;
}) {
  return (
    <div
      className="add-seg"
      role="group"
      aria-label={`Role for ${name}`}
      data-no-toggle="1"
      onClick={(e) => e.stopPropagation()}
    >
      {(["headliner", "support"] as const).map((t) => (
        <button
          key={t}
          type="button"
          className="add-seg__opt"
          aria-pressed={tier === t}
          disabled={disabled}
          onClick={() => onChange(t)}
        >
          {t === "headliner" ? "Headliner" : "Support"}
        </button>
      ))}
    </div>
  );
}
