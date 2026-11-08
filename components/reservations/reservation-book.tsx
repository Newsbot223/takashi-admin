'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  ChevronLeft,
  ChevronRight,
  Footprints,
  MessageSquare,
  Phone,
  Plus,
  Settings2,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ReservationDetailsSheet } from '@/components/reservations/reservation-details-sheet';
import { QuickAddDialog } from '@/components/reservations/quick-add-dialog';
import { CapacityDialog } from '@/components/reservations/capacity-dialog';
import { updateReservationStatusAction } from '@/app/(dashboard)/reservations/actions';
import { toFriendlyReservationError } from '@/lib/reservations/error-messages';
import {
  addDays,
  berlinNow,
  EVENING_FROM,
  isClosedDay,
  slotsForDate,
  toMinutes,
} from '@/lib/reservations/hours';
import { capacityLevel, slotCapacity, type SlotCapacity } from '@/lib/reservations/capacity';
import type { BookDayCount, BookReservation, ReservationSettings } from '@/lib/reservations/book';

type ReservationBookProps = {
  date: string;
  today: string;
  reservations: BookReservation[];
  dayCounts: BookDayCount[];
  settings: ReservationSettings;
};

const LATE_AFTER_MINUTES = 15;

function weekdayLong(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'long', timeZone: 'UTC' });
}
function weekdayShort(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'UTC' });
}
function dateLong(iso: string) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('de-DE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function relativeLabel(date: string, today: string) {
  if (date === today) return 'Heute';
  if (date === addDays(today, 1)) return 'Morgen';
  if (date === addDays(today, -1)) return 'Gestern';
  return null;
}

export function ReservationBook({ date, today, reservations, dayCounts, settings }: ReservationBookProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const [capacityOpen, setCapacityOpen] = useState(false);
  const [nowMin, setNowMin] = useState(() => toMinutes(berlinNow()));

  // Daten jede Minute auffrischen (neue Online-Reservierungen, verspätete Gäste).
  useEffect(() => {
    const id = setInterval(() => {
      setNowMin(toMinutes(berlinNow()));
      if (!document.hidden) router.refresh();
    }, 60_000);
    return () => clearInterval(id);
  }, [router]);

  // Pfeiltasten blättern im Buch (nicht während Eingaben/Dialogen).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (addOpen || capacityOpen || selectedId) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'ArrowLeft') router.push(`/reservations?d=${addDays(date, -1)}`);
      if (e.key === 'ArrowRight') router.push(`/reservations?d=${addDays(date, 1)}`);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, date, addOpen, capacityOpen, selectedId]);

  const active = reservations.filter((r) => r.status !== 'cancelled');
  const guests = active.reduce((sum, r) => sum + r.persons, 0);
  const lunch = active.filter((r) => r.time < EVENING_FROM);
  const evening = active.filter((r) => r.time >= EVENING_FROM);
  const pendingCount = active.filter((r) => r.status === 'pending').length;
  const closed = isClosedDay(date);
  const isToday = date === today;
  const rel = relativeLabel(date, today);

  const groups = useMemo(() => {
    const map = new Map<string, BookReservation[]>();
    for (const r of reservations) {
      const list = map.get(r.time) ?? [];
      list.push(r);
      map.set(r.time, list);
    }
    return [...map.entries()];
  }, [reservations]);

  const slots = useMemo(() => slotsForDate(date), [date]);
  const maxGuests = Math.max(1, ...dayCounts.map((d) => d.guests));

  function changeStatus(id: string, status: string, label: string) {
    setBusyId(id);
    startTransition(async () => {
      const result = await updateReservationStatusAction(id, status);
      setBusyId(null);
      if (!result.ok) {
        toast.error(toFriendlyReservationError(result.error));
        return;
      }
      toast.success(label);
      router.refresh();
    });
  }

  function openAdd(asWalkIn: boolean) {
    setWalkIn(asWalkIn);
    setAddOpen(true);
  }

  return (
    <div className="space-y-4">
      {/* Wochenleiste */}
      <div className="flex items-stretch gap-1.5">
        {dayCounts.map((d) => {
          const isSel = d.date === date;
          const dayClosed = isClosedDay(d.date);
          return (
            <Link
              key={d.date}
              href={`/reservations?d=${d.date}`}
              className={cn(
                'flex flex-1 flex-col items-center rounded-lg border px-1 py-2 text-center transition-colors',
                isSel ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-accent',
                dayClosed && !isSel && 'opacity-50',
              )}
            >
              <span className={cn('text-xs', isSel ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                {d.date === today ? 'Heute' : weekdayShort(d.date)}
              </span>
              <span className="text-lg leading-tight font-semibold">{Number(d.date.slice(8, 10))}</span>
              <span
                className={cn(
                  'mt-1 h-1 rounded-full',
                  isSel ? 'bg-primary-foreground/70' : d.guests > 0 ? 'bg-primary/60' : 'bg-border',
                )}
                style={{ width: `${d.guests > 0 ? 18 + (d.guests / maxGuests) * 60 : 18}%` }}
              />
              <span className={cn('mt-1 text-[11px]', isSel ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                {dayClosed ? 'Ruhetag' : d.reservations > 0 ? `${d.reservations} · ${d.guests} P.` : '–'}
              </span>
            </Link>
          );
        })}
      </div>

      {/* Buchseite */}
      <div className="bg-card rounded-xl border shadow-sm">
        <div className="flex items-center gap-2 border-b px-3 py-4 sm:px-5">
          <Button asChild variant="outline" size="icon" aria-label="Vorheriger Tag">
            <Link href={`/reservations?d=${addDays(date, -1)}`}>
              <ChevronLeft />
            </Link>
          </Button>
          <div className="min-w-0 flex-1 text-center">
            <div className="font-serif text-3xl leading-tight capitalize">{weekdayLong(date)}</div>
            <div className="text-muted-foreground text-sm">
              {dateLong(date)}
              {rel ? ` · ${rel}` : ''}
              {closed ? ' · Ruhetag' : ''}
            </div>
          </div>
          <Button asChild variant="outline" size="icon" aria-label="Nächster Tag">
            <Link href={`/reservations?d=${addDays(date, 1)}`}>
              <ChevronRight />
            </Link>
          </Button>
        </div>

        <div className="space-y-4 px-3 py-4 sm:px-5">
          {!isToday && (
            <div className="-mt-1 text-center">
              <Link href="/reservations" className="text-primary text-sm underline-offset-4 hover:underline">
                Zu heute springen
              </Link>
            </div>
          )}

          {/* Kennzahlen */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Reservierungen" value={active.length} />
            <Metric label="Gäste" value={guests} />
            <Metric label="Mittag / Abend" value={`${lunch.length} / ${evening.length}`} />
            <Metric
              label="Offen (online)"
              value={pendingCount}
              highlight={pendingCount > 0}
            />
          </div>

          {/* Aktionen */}
          <div className="flex flex-wrap gap-2">
            <Button size="lg" className="flex-1" onClick={() => openAdd(false)}>
              <Plus /> Reservierung
            </Button>
            {isToday && (
              <Button size="lg" variant="outline" className="flex-1" onClick={() => openAdd(true)}>
                <Footprints /> Walk-in
              </Button>
            )}
            <Button
              size="lg"
              variant="ghost"
              aria-label="Kapazität einstellen"
              title={`Kapazität: ${settings.totalSeats} Plätze · ${settings.stayMinutes} Min.`}
              onClick={() => setCapacityOpen(true)}
            >
              <Settings2 />
            </Button>
          </div>

          {/* Auslastung */}
          {!closed && slots.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs">
                {settings.tables.length > 0
                  ? `Freie Tische · ${settings.tables.reduce((n, t) => n + t.count, 0)} Tische, ${settings.totalSeats} Plätze, ${settings.stayMinutes} Min. pro Tisch`
                  : `Freie Plätze · ${settings.totalSeats} Plätze, ${settings.stayMinutes} Min. pro Tisch`}
              </p>
              <div className="flex gap-1 overflow-x-auto pb-1">
                {slots.map((s) => {
                  const cap = slotCapacity(s, reservations, settings);
                  const level = capacityLevel(cap, settings.totalSeats);
                  const past = isToday && toMinutes(s) + 30 <= nowMin;
                  return (
                    <div
                      key={s}
                      title={capacityTitle(cap)}
                      className={cn(
                        'flex min-w-12 flex-col items-center rounded-md border px-1.5 py-1 text-xs',
                        level === 'full' && 'border-red-200 bg-red-50 text-red-800',
                        level === 'tight' && 'border-amber-200 bg-amber-50 text-amber-900',
                        level === 'ok' && 'bg-background',
                        past && 'opacity-40',
                      )}
                    >
                      <span className="font-medium">{s}</span>
                      <span>{capacityShort(cap)}</span>
                    </div>
                  );
                })}
              </div>
              {isToday && settings.tables.length > 0 && (
                <NowFree cap={slotCapacity(minutesToHhmm(nowMin), reservations, settings)} />
              )}
            </div>
          )}

          {/* Liste */}
          {reservations.length === 0 ? (
            <div className="text-muted-foreground py-10 text-center text-sm">
              {closed ? 'Ruhetag – keine Reservierungen.' : 'Noch keine Reservierungen für diesen Tag.'}
            </div>
          ) : (
            <div>
              {groups.map(([time, list]) => {
                const groupGuests = list.filter((r) => r.status !== 'cancelled').reduce((s, r) => s + r.persons, 0);
                return (
                  <div key={time}>
                    <div className="text-muted-foreground mt-3 mb-1 flex items-baseline gap-2 text-sm">
                      <span className="text-foreground text-base font-semibold">{time}</span>
                      {groupGuests > 0 && <span>· {groupGuests} Gäste</span>}
                    </div>
                    {list.map((r) => (
                      <BookRow
                        key={r.id}
                        reservation={r}
                        late={
                          isToday &&
                          r.status === 'confirmed' &&
                          toMinutes(r.time) + LATE_AFTER_MINUTES < nowMin
                        }
                        busy={isPending && busyId === r.id}
                        onOpen={() => setSelectedId(r.id)}
                        onStatus={changeStatus}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <QuickAddDialog
        key={`add-${addOpen}-${walkIn}-${date}`}
        open={addOpen}
        onOpenChange={setAddOpen}
        date={date}
        walkIn={walkIn}
        dayReservations={reservations}
        settings={settings}
      />
      <CapacityDialog key={`cap-${capacityOpen}`} open={capacityOpen} onOpenChange={setCapacityOpen} settings={settings} />
      <ReservationDetailsSheet reservationId={selectedId} onClose={() => setSelectedId(null)} />
    </div>
  );
}

function minutesToHhmm(m: number) {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function capacityShort(cap: SlotCapacity) {
  if (cap.mode === 'tables') return cap.overbooked || cap.freeTables === 0 ? 'voll' : `${cap.freeTables} T.`;
  return cap.freeSeats <= 0 ? 'voll' : String(cap.freeSeats);
}

function capacityTitle(cap: SlotCapacity) {
  if (cap.mode === 'seats') return `${Math.max(0, cap.freeSeats)} Plätze frei`;
  if (cap.overbooked) return 'Überbucht – mehr Gäste als Tische';
  if (cap.freeTables === 0) return 'Alle Tische belegt';
  return 'Frei: ' + cap.freeBySize.map((g) => `${g.count}× ${g.seats}er`).join(', ');
}

/** „Jetzt frei“: welche Tische gerade frei sind — für Walk-ins. */
function NowFree({ cap }: { cap: SlotCapacity }) {
  return (
    <p className="text-sm">
      <span className="text-muted-foreground">Jetzt frei: </span>
      {cap.overbooked || cap.freeTables === 0 ? (
        <span className="font-medium text-red-700">kein Tisch</span>
      ) : (
        cap.freeBySize.map((g, i) => (
          <span key={g.seats}>
            {i > 0 && <span className="text-muted-foreground"> · </span>}
            <span className="font-medium">{g.count}×</span> {g.seats}er
          </span>
        ))
      )}
    </p>
  );
}

function Metric({ label, value, highlight }: { label: string; value: number | string; highlight?: boolean }) {
  return (
    <div
      className={cn(
        'rounded-lg px-3 py-2',
        highlight ? 'border border-amber-200 bg-amber-50 text-amber-900' : 'bg-muted/60',
      )}
    >
      <div className={cn('text-xs', highlight ? 'text-amber-800' : 'text-muted-foreground')}>{label}</div>
      <div className="text-xl font-semibold">{value}</div>
    </div>
  );
}

type BookRowProps = {
  reservation: BookReservation;
  late: boolean;
  busy: boolean;
  onOpen: () => void;
  onStatus: (id: string, status: string, label: string) => void;
};

function BookRow({ reservation: r, late, busy, onOpen, onStatus }: BookRowProps) {
  const cancelled = r.status === 'cancelled';
  const arrived = r.status === 'arrived';

  return (
    <div
      className={cn(
        'flex items-center gap-3 border-t py-2.5 first:border-t-0',
        cancelled && 'opacity-50',
        late && 'bg-red-50/60',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <span
          className={cn(
            'flex h-9 min-w-12 shrink-0 items-center justify-center rounded-md text-sm font-semibold',
            arrived ? 'bg-green-100 text-green-900' : 'bg-muted',
          )}
        >
          {r.persons} P.
        </span>
        <span className="min-w-0">
          <span className={cn('block truncate font-medium', cancelled && 'line-through')}>
            {r.customerName}
            {r.status === 'pending' && (
              <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-blue-900">
                neu online
              </span>
            )}
            {late && (
              <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 align-middle text-[11px] font-medium text-red-800">
                verspätet
              </span>
            )}
          </span>
          <span className="text-muted-foreground flex min-w-0 items-center gap-3 text-xs">
            {r.customerPhone && (
              <span className="inline-flex items-center gap-1">
                <Phone className="size-3" />
                {r.customerPhone}
              </span>
            )}
            {r.comment && (
              <span className="inline-flex min-w-0 items-center gap-1 text-amber-800">
                <MessageSquare className="size-3 shrink-0" />
                <span className="truncate">{r.comment}</span>
              </span>
            )}
          </span>
        </span>
      </button>

      <div className="shrink-0">
        {r.status === 'pending' && (
          <Button size="sm" disabled={busy} onClick={() => onStatus(r.id, 'confirmed', 'Bestätigt')}>
            Bestätigen
          </Button>
        )}
        {r.status === 'confirmed' && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            className="border-green-300 text-green-800 hover:bg-green-50"
            onClick={() => onStatus(r.id, 'arrived', `${r.customerName} ist da`)}
          >
            Ist da
          </Button>
        )}
        {arrived && <span className="text-sm font-medium text-green-700">Da ✓</span>}
        {cancelled && <span className="text-muted-foreground text-sm">Storniert</span>}
      </div>
    </div>
  );
}
