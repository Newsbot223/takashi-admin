'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Footprints, Phone, User } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  addDays,
  berlinNow,
  berlinToday,
  isClosedDay,
  slotsForDate,
  toMinutes,
} from '@/lib/reservations/hours';
import { canSeat, capacityLevel, slotCapacity } from '@/lib/reservations/capacity';
import {
  createQuickReservationAction,
  searchGuestsAction,
  type GuestSuggestion,
} from '@/app/(dashboard)/reservations/book-actions';
import type { BookReservation, ReservationSettings } from '@/lib/reservations/book';

const PERSON_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8];
const NOTE_TAGS = ['Kinderstuhl', 'Geburtstag', 'Allergie', 'Ruhiger Tisch'];

type QuickAddDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Datum der aktuell offenen Buchseite. */
  date: string;
  /** Walk-in-Modus: Uhrzeit = jetzt, Status „Gast eingetroffen“, Name optional. */
  walkIn: boolean;
  /** Reservierungen des Tages der Buchseite (für „x frei“). */
  dayReservations: BookReservation[];
  settings: ReservationSettings;
};

function chip(active: boolean) {
  return cn(
    'h-10 min-w-11 rounded-md border px-3 text-sm font-medium transition-colors',
    active
      ? 'border-primary bg-primary text-primary-foreground'
      : 'bg-background hover:bg-accent hover:text-accent-foreground',
  );
}

function roundDownToFive(hhmm: string) {
  const m = toMinutes(hhmm);
  const r = m - (m % 5);
  return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
}

export function QuickAddDialog({
  open,
  onOpenChange,
  date,
  walkIn,
  dayReservations,
  settings,
}: QuickAddDialogProps) {
  const router = useRouter();
  const [isSaving, startSaving] = useTransition();

  const today = berlinToday();
  // Der Dialog wird bei jedem Öffnen neu gemountet (key im Eltern-Element),
  // daher starten alle Felder hier frisch — Datum = Datum der Buchseite.
  const [selDate, setSelDate] = useState(walkIn ? today : date);
  const [persons, setPersons] = useState<number | null>(walkIn ? null : 2);
  const [morePersons, setMorePersons] = useState('');
  const [time, setTime] = useState<string | null>(() => (walkIn ? roundDownToFive(berlinNow()) : null));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<{ term: string; guests: GuestSuggestion[] }>({ term: '', guests: [] });
  const [pickedGuest, setPickedGuest] = useState<string | null>(null);
  const searchSeq = useRef(0);

  // Stammgast-Suche (Name oder Telefon), leicht verzögert.
  const searchTerm = (phone.replace(/\D/g, '').length >= 3 ? phone : name).trim();
  useEffect(() => {
    if (!open || pickedGuest || searchTerm.length < 2) return;
    const seq = ++searchSeq.current;
    const id = setTimeout(async () => {
      const guests = await searchGuestsAction(searchTerm);
      if (seq === searchSeq.current) setFound({ term: searchTerm, guests });
    }, 250);
    return () => clearTimeout(id);
  }, [searchTerm, open, pickedGuest]);
  const suggestions = !pickedGuest && found.term === searchTerm ? found.guests : [];

  const slots = useMemo(() => slotsForDate(selDate), [selDate]);
  const nowMin = toMinutes(berlinNow());
  const visibleSlots = useMemo(
    () => (selDate === today ? slots.filter((s) => toMinutes(s) >= nowMin - 30) : slots),
    [slots, selDate, today, nowMin],
  );

  // „x frei“ kennen wir nur für den Tag der Buchseite (dort sind die Daten geladen).
  const knowsCapacity = selDate === date;
  const effectivePersons = persons ?? (Number(morePersons) || 0);

  function pickGuest(g: GuestSuggestion) {
    setName(g.name);
    setPhone(g.phone);
    setPickedGuest(g.customerId);
  }

  function toggleTag(tag: string) {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  }

  function submit() {
    setError(null);
    const p = persons ?? Number(morePersons);
    if (!p || p < 1) {
      setError('Bitte Anzahl der Gäste wählen.');
      return;
    }
    if (!time) {
      setError('Bitte Uhrzeit wählen.');
      return;
    }
    if (!walkIn && !name.trim() && !phone.trim()) {
      setError('Bitte Name oder Telefonnummer eingeben.');
      return;
    }
    const comment = [...tags, note.trim()].filter(Boolean).join(', ');

    startSaving(async () => {
      const result = await createQuickReservationAction({
        name: name.trim(),
        phone: phone.trim(),
        date: selDate,
        time,
        persons: p,
        comment,
        walkIn,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success(walkIn ? `Walk-in eingetragen: ${p} Pers.` : `Reservierung gespeichert: ${time} · ${p} Pers.`);
      onOpenChange(false);
      if (selDate !== date && !walkIn) {
        router.push(`/reservations?d=${selDate}`);
      } else {
        router.refresh();
      }
    });
  }

  const dateLabel = new Date(`${selDate}T12:00:00Z`).toLocaleDateString('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{walkIn ? 'Walk-in – Gäste sind da' : 'Neue Reservierung'}</DialogTitle>
          <DialogDescription>
            {walkIn
              ? `Jetzt, ${time ?? ''} Uhr · Name ist optional`
              : 'Personen → Uhrzeit → Name oder Telefon → Speichern'}
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {/* 1 · Personen */}
          <section className="space-y-2">
            <p className="text-muted-foreground text-sm font-medium">1 · Personen</p>
            <div className="flex flex-wrap gap-2">
              {PERSON_CHOICES.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={chip(persons === n)}
                  onClick={() => {
                    setPersons(n);
                    setMorePersons('');
                  }}
                >
                  {n}
                </button>
              ))}
              <Input
                inputMode="numeric"
                placeholder="mehr"
                aria-label="Mehr Personen"
                className={cn('h-10 w-20', persons === null && morePersons && 'border-primary')}
                value={morePersons}
                onChange={(e) => {
                  setMorePersons(e.target.value.replace(/\D/g, '').slice(0, 3));
                  setPersons(null);
                }}
              />
            </div>
          </section>

          {walkIn && time && effectivePersons > 0 && knowsCapacity && (
            <p
              className={cn(
                'rounded-md border px-3 py-2 text-sm',
                canSeat(time, dayReservations, settings, effectivePersons)
                  ? 'border-green-200 bg-green-50 text-green-900'
                  : 'border-red-200 bg-red-50 text-red-900',
              )}
            >
              {canSeat(time, dayReservations, settings, effectivePersons)
                ? 'Passt – es ist ein Tisch frei.'
                : 'Gerade kein passender Tisch frei.'}
            </p>
          )}

          {/* 2 · Datum + Uhrzeit (bei Walk-in: jetzt) */}
          {!walkIn && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-sm font-medium">2 · Uhrzeit · {dateLabel}</p>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Heute', value: today },
                    { label: 'Morgen', value: addDays(today, 1) },
                  ].map((d) => (
                    <button
                      key={d.label}
                      type="button"
                      className={cn(chip(selDate === d.value), 'h-8 min-w-0 px-2.5 text-xs')}
                      onClick={() => {
                        setSelDate(d.value);
                        setTime(null);
                      }}
                    >
                      {d.label}
                    </button>
                  ))}
                  <Input
                    type="date"
                    aria-label="Datum wählen"
                    className="h-8 w-36 text-xs"
                    value={selDate}
                    min={today}
                    onChange={(e) => {
                      if (e.target.value) {
                        setSelDate(e.target.value);
                        setTime(null);
                      }
                    }}
                  />
                </div>
              </div>

              {isClosedDay(selDate) ? (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  Ruhetag – trotzdem eintragen? Uhrzeit unten eingeben.
                </p>
              ) : visibleSlots.length === 0 ? (
                <p className="text-muted-foreground text-sm">Heute keine Uhrzeiten mehr – Uhrzeit unten eingeben.</p>
              ) : (
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {visibleSlots.map((s) => {
                    const cap = knowsCapacity ? slotCapacity(s, dayReservations, settings) : null;
                    const fits = cap ? canSeat(s, dayReservations, settings, effectivePersons) : true;
                    const after =
                      cap && effectivePersons > 0
                        ? slotCapacity(s, dayReservations, settings, effectivePersons)
                        : cap;
                    const level = !cap || !after ? 'ok' : !fits ? 'full' : capacityLevel(after, settings.totalSeats);
                    const label = !cap
                      ? null
                      : !fits
                        ? 'voll'
                        : cap.mode === 'tables'
                          ? `${cap.freeTables} Tische`
                          : `${cap.freeSeats} frei`;
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setTime(s)}
                        className={cn(
                          'flex h-12 flex-col items-center justify-center rounded-md border text-sm font-medium transition-colors',
                          time === s
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'bg-background hover:bg-accent',
                        )}
                      >
                        {s}
                        {label !== null && (
                          <span
                            className={cn(
                              'text-[11px] font-normal',
                              time === s
                                ? 'text-primary-foreground/80'
                                : level === 'full'
                                  ? 'text-red-600'
                                  : level === 'tight'
                                    ? 'text-amber-600'
                                    : 'text-muted-foreground',
                            )}
                          >
                            {label}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground text-xs">Andere Uhrzeit:</span>
                <Input
                  type="time"
                  aria-label="Uhrzeit frei eingeben"
                  className="h-8 w-28 text-sm"
                  value={time ?? ''}
                  onChange={(e) => setTime(e.target.value || null)}
                />
              </div>
            </section>
          )}

          {/* 3 · Gast */}
          <section className="space-y-2">
            <p className="text-muted-foreground text-sm font-medium">
              {walkIn ? '2 · Gast (optional)' : '3 · Name oder Telefon'}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="relative">
                <User className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <Input
                  autoFocus={!walkIn}
                  placeholder="Name"
                  className="h-10 pl-8"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setPickedGuest(null);
                  }}
                />
              </div>
              <div className="relative">
                <Phone className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <Input
                  type="tel"
                  inputMode="tel"
                  placeholder="Telefon"
                  className="h-10 pl-8"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setPickedGuest(null);
                  }}
                />
              </div>
            </div>
            {suggestions.length > 0 && (
              <div className="space-y-1">
                {suggestions.map((g) => (
                  <button
                    key={g.customerId}
                    type="button"
                    onClick={() => pickGuest(g)}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-left text-sm text-blue-900 hover:bg-blue-100"
                  >
                    <span className="truncate">
                      <span className="font-medium">{g.name}</span> · {g.phone}
                    </span>
                    <span className="shrink-0 text-xs">
                      {g.visits > 0 ? `Stammgast · ${g.visits}×` : 'bekannt'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Notizen */}
          <section className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {NOTE_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={cn(chip(tags.includes(tag)), 'h-8 min-w-0 px-2.5 text-xs')}
                  onClick={() => toggleTag(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
            <Input placeholder="Notiz (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          </section>

          {error && <p className="text-destructive text-sm">{error}</p>}

          <div className="flex items-center justify-between gap-3 border-t pt-4">
            <p className="text-muted-foreground min-w-0 truncate text-sm">
              {dateLabel} · {time ?? '—'} · {effectivePersons || '—'} Pers.
              {name.trim() ? ` · ${name.trim()}` : ''}
            </p>
            <Button type="submit" size="lg" disabled={isSaving} className="shrink-0">
              {walkIn && <Footprints />}
              {isSaving ? 'Speichert…' : walkIn ? 'Eintragen' : 'Speichern'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
