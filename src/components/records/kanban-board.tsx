'use client';

/**
 * Board view: one column per dropdown value. Drag a card to another column (or use its "Move to"
 * menu) to change the value; column headers show the count and an optional total.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CircleAlert, Loader2, X } from 'lucide-react';
import { FieldValue, type DisplayField } from '@/components/records/field-value';
import { formatFor } from '@/lib/data/conditions';
import { updateRecordField } from '@/lib/data/grid-actions';
import type { FormatRule } from '@/lib/db/schema';
import { formatINRShort, formatNumberIN } from '@/lib/india';

export interface BoardCard {
  id: string;
  values: Record<string, unknown>;
  refNames: Record<string, string>;
  canEdit: boolean;
}

export interface BoardLane {
  value: string;
  label: string;
  color?: string;
}

const BLANK = '';

export function KanbanBoard({
  object,
  recordHref,
  appHref,
  field,
  lanes,
  cards: serverCards,
  cardFields,
  sumField,
  formatRules,
}: {
  object: string;
  recordHref: string;
  appHref: string;
  /** The dropdown the columns come from. */
  field: { apiName: string; label: string };
  lanes: BoardLane[];
  cards: BoardCard[];
  /** Extra fields shown on each card. */
  cardFields: (DisplayField & { label: string })[];
  sumField?: DisplayField & { label: string };
  formatRules: FormatRule[];
}) {
  const router = useRouter();
  const [cards, setCards] = useState(serverCards);
  const [prev, setPrev] = useState(serverCards);
  if (prev !== serverCards) {
    setPrev(serverCards);
    setCards(serverCards);
  }
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [error, setError] = useState<{ text: string; retry?: () => void } | null>(null);

  const laneOf = (c: BoardCard) => {
    const v = c.values[field.apiName];
    return v === null || v === undefined ? BLANK : String(v);
  };
  // Values no longer in the dropdown still get a column, so no card disappears.
  const extra = [...new Set(cards.map(laneOf))].filter((v) => v !== BLANK && !lanes.some((l) => l.value === v)).map((v) => ({ value: v, label: v }));
  const allLanes: BoardLane[] = [...(cards.some((c) => laneOf(c) === BLANK) ? [{ value: BLANK, label: `No ${field.label}` }] : []), ...lanes, ...extra];

  async function moveCard(id: string, to: string, allowDuplicates = false) {
    const card = cards.find((c) => c.id === id);
    if (!card || laneOf(card) === to || !card.canEdit) return;
    setError(null);
    setCards((cs) => cs.map((c) => (c.id === id ? { ...c, values: { ...c.values, [field.apiName]: to || null } } : c)));
    setSaving((s) => new Set(s).add(id));
    const res = await updateRecordField(object, id, field.apiName, to, allowDuplicates);
    setSaving((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
    if (res.ok) {
      setCards((cs) => cs.map((c) => (c.id === id ? { ...c, values: res.values, refNames: res.refNames } : c)));
      router.refresh();
    } else {
      setCards((cs) => cs.map((c) => (c.id === id ? card : c)));
      setError({ text: `${String(card.values.name || 'Record')}: ${res.error}`, retry: res.canOverride ? () => moveCard(id, to, true) : undefined });
    }
  }

  const total = (list: BoardCard[]) => {
    if (!sumField) return null;
    const n = list.reduce((a, c) => a + (Number(c.values[sumField.apiName]) || 0), 0);
    const t = sumField.type === 'currency' || sumField.settings.returnType === 'currency' ? formatINRShort(n) : formatNumberIN(n, Number.isInteger(n) ? 0 : 2);
    return t;
  };

  return (
    <div className="space-y-2">
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div className="flex-1">
            {error.text}
            {error.retry && (
              <button type="button" className="btn-secondary ml-3 !py-0.5" onClick={error.retry}>
                Move anyway
              </button>
            )}
          </div>
          <button type="button" onClick={() => setError(null)} aria-label="Close message">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="flex gap-3 overflow-x-auto pb-3" role="list" aria-label={`Board by ${field.label}`}>
        {allLanes.map((lane) => {
          const list = cards.filter((c) => laneOf(c) === lane.value);
          const t = total(list);
          return (
            <section
              key={lane.value || '__blank'}
              role="listitem"
              aria-label={`${lane.label}: ${list.length}`}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                setOver(lane.value);
              }}
              onDragLeave={() => setOver((o) => (o === lane.value ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData('text/plain') || dragId;
                setOver(null);
                setDragId(null);
                if (id) void moveCard(id, lane.value);
              }}
              className={`flex w-72 shrink-0 flex-col rounded-xl border bg-gray-50/80 ${over === lane.value ? 'border-[var(--el-primary)] bg-el-tint/60' : 'border-line'}`}
            >
              <header className="border-b border-line px-3 py-2.5" style={lane.color ? { borderTop: `3px solid ${lane.color}`, borderRadius: '0.75rem 0.75rem 0 0' } : undefined}>
                <div className="flex items-center gap-2">
                  <h3 className="truncate text-sm font-semibold">{lane.label}</h3>
                  <span className="rounded-full bg-white px-2 text-xs text-muted ring-1 ring-line">{list.length}</span>
                </div>
                {t !== null && (
                  <p className="mt-0.5 text-xs text-muted">
                    {sumField!.label}: <span className="font-medium tabular-nums text-ink">{t}</span>
                  </p>
                )}
              </header>
              <ul className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto p-2" style={{ maxHeight: '65vh' }}>
                {list.map((card) => {
                  const fmt = formatFor(formatRules, card.values);
                  return (
                    <li
                      key={card.id}
                      draggable={card.canEdit}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', card.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDragId(card.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOver(null);
                      }}
                      style={fmt.row}
                      className={`rounded-lg border border-line bg-white p-3 text-sm shadow-sm ${card.canEdit ? 'cursor-grab active:cursor-grabbing' : ''} ${dragId === card.id ? 'opacity-50' : ''}`}
                    >
                      <div className="flex items-start gap-2">
                        <Link href={`${recordHref}/${card.id}`} className="min-w-0 flex-1 break-words font-medium text-el hover:underline" style={fmt.row ? { color: 'inherit' } : undefined}>
                          {String(card.values.name || '(no name)')}
                        </Link>
                        {saving.has(card.id) && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted" aria-label="Saving" />}
                      </div>
                      {cardFields.length > 0 && (
                        <dl className="mt-1.5 space-y-0.5 text-xs">
                          {cardFields.map((f) => (
                            <div key={f.apiName} className="flex gap-1.5" style={fmt.cells[f.apiName] ? { ...fmt.cells[f.apiName], borderRadius: 4, padding: '0 4px' } : undefined}>
                              <dt className="shrink-0 text-muted">{f.label}:</dt>
                              <dd className="min-w-0 truncate">
                                <FieldValue field={f} value={card.values[f.apiName]} refName={card.refNames[f.apiName]} appHref={appHref} />
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      {card.canEdit && (
                        <label className="mt-2 flex items-center gap-1.5 text-xs text-muted">
                          <span className="sr-only sm:not-sr-only">Move to</span>
                          <select
                            className="min-w-0 flex-1 rounded border border-line bg-white px-1 py-0.5 text-xs"
                            value={lane.value}
                            onChange={(e) => void moveCard(card.id, e.target.value)}
                            aria-label={`Move ${String(card.values.name || 'card')} to another ${field.label.toLowerCase()}`}
                          >
                            {allLanes.map((l) => (
                              <option key={l.value || '__blank'} value={l.value}>
                                {l.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </li>
                  );
                })}
                {list.length === 0 && <li className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-xs text-muted">Drop cards here</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
