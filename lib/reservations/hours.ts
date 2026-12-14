import { RESTAURANT_NAME } from '@/lib/restaurant';

/**
 * Öffnungszeiten für Reservierungen — dieselben Fenster wie RES_HOURS auf der
 * Website (index.html). Schlüssel = Wochentag (0 = Sonntag), Werte = [von, bis]
 * als 'HH:MM'. Ändern sich die Zeiten auf der Website, hier mitziehen.
 */
type Windows = Record<number, [string, string][]>;

const TAKASHI_HOURS: Windows = {
  0: [['12:00', '22:00']],
  1: [],
  2: [['11:00', '15:00'], ['17:00', '22:00']],
  3: [['11:00', '15:00'], ['17:00', '22:00']],
  4: [['11:00', '15:00'], ['17:00', '22:00']],
  5: [['11:00', '15:00'], ['17:00', '22:00']],
  6: [['11:00', '23:00']],
};

const MIRA_HOURS: Windows = {
  0: [['11:00', '22:00']],
  1: [],
  2: [['11:00', '22:00']],
  3: [['11:00', '22:00']],
  4: [['11:00', '22:00']],
  5: [['11:00', '22:00']],
  6: [['11:00', '22:00']],
};

export const RESERVATION_HOURS: Windows = RESTAURANT_NAME.toLowerCase().includes('mira')
  ? MIRA_HOURS
  : TAKASHI_HOURS;

/** Sondertage (Feiertage / zusätzliche Öffnungstage), gelten vor den Wochentagszeiten.
 *  [] = geschlossen. Identisch mit RES_SPECIAL auf der Website. */
export const SPECIAL_DAYS: Record<string, [string, string][]> = {
  '2026-12-21': [['11:00', '22:00']],
  '2026-12-28': [['11:00', '22:00']],
  '2026-12-24': [],
  '2026-12-25': [],
  '2027-01-01': [],
};

/** Zeitfenster eines Datums: Sondertag oder normaler Wochentag. */
export function windowsForDate(isoDate: string): [string, string][] {
  if (Object.prototype.hasOwnProperty.call(SPECIAL_DAYS, isoDate)) return SPECIAL_DAYS[isoDate];
  return RESERVATION_HOURS[weekdayOf(isoDate)] ?? [];
}

export const SLOT_STEP_MINUTES = 30;
/** Ab dieser Uhrzeit zählt eine Reservierung als „Abend“. */
export const EVENING_FROM = '16:00';

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Wochentag eines ISO-Datums (YYYY-MM-DD), unabhängig von der Server-Zeitzone. */
export function weekdayOf(isoDate: string): number {
  return new Date(`${isoDate}T12:00:00Z`).getUTCDay();
}

export function isClosedDay(isoDate: string): boolean {
  return windowsForDate(isoDate).length === 0;
}

/** Alle Reservierungs-Uhrzeiten eines Tages (letzter Slot 30 Min. vor Schluss, wie auf der Website). */
export function slotsForDate(isoDate: string): string[] {
  const windows = windowsForDate(isoDate);
  const slots: string[] = [];
  for (const [from, to] of windows) {
    for (let t = toMinutes(from); t <= toMinutes(to) - 30; t += SLOT_STEP_MINUTES) {
      slots.push(fromMinutes(t));
    }
  }
  return slots;
}

/** Heutiges Datum in Europe/Berlin als YYYY-MM-DD. */
export function berlinToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
}

/** Aktuelle Uhrzeit in Europe/Berlin als HH:MM. */
export function berlinNow(): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isIsoDate(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
}
