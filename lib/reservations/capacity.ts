import { toMinutes } from '@/lib/reservations/hours';

export type TableGroup = { seats: number; count: number };

type Occupant = { time: string; persons: number; status: string };

type CapacitySettings = { totalSeats: number; stayMinutes: number; tables: TableGroup[] };

export type SlotCapacity = {
  /** 'tables' = nach Tischplan, 'seats' = nur nach Sitzplätzen (kein Tischplan hinterlegt). */
  mode: 'tables' | 'seats';
  /** Freie Sitzplätze (bei Tischplan: Summe der Plätze an freien Tischen). */
  freeSeats: number;
  /** Anzahl freier Tische (nur Tischplan). */
  freeTables: number;
  /** Freie Tische je Größe, z. B. [{ seats: 2, count: 5 }, …] (nur Tischplan). */
  freeBySize: TableGroup[];
  /** Mehr Gäste als Tische/Plätze. */
  overbooked: boolean;
};

/** Gäste, die zu `slot` am Tisch sitzen: Ankunft <= slot < Ankunft + Aufenthaltsdauer. */
function partiesAt(slot: string, reservations: Occupant[], stayMinutes: number): number[] {
  const t = toMinutes(slot);
  const parties: number[] = [];
  for (const r of reservations) {
    if (r.status === 'cancelled') continue;
    const start = toMinutes(r.time);
    if (start <= t && t < start + stayMinutes) parties.push(r.persons);
  }
  return parties;
}

/**
 * Verteilt Gruppen auf Tische (größte Gruppe zuerst): jede Gruppe bekommt den
 * kleinsten passenden Tisch; passt keiner, werden die größten freien Tische
 * zusammengestellt. Gibt die übrig gebliebenen Tische zurück.
 */
function seatParties(tableSizes: number[], parties: number[]): { free: number[]; overflow: boolean } {
  const free = [...tableSizes].sort((a, b) => a - b);
  let overflow = false;
  for (const p of [...parties].sort((a, b) => b - a)) {
    const idx = free.findIndex((size) => size >= p);
    if (idx >= 0) {
      free.splice(idx, 1);
      continue;
    }
    let need = p;
    while (need > 0 && free.length > 0) need -= free.pop()!;
    if (need > 0) overflow = true;
  }
  return { free, overflow };
}

function expandTables(tables: TableGroup[]): number[] {
  return tables.flatMap((t) => Array.from({ length: t.count }, () => t.seats));
}

function groupSizes(sizes: number[]): TableGroup[] {
  const map = new Map<number, number>();
  for (const s of sizes) map.set(s, (map.get(s) ?? 0) + 1);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([seats, count]) => ({ seats, count }));
}

export function slotCapacity(
  slot: string,
  reservations: Occupant[],
  settings: CapacitySettings,
  extraParty?: number,
): SlotCapacity {
  const parties = partiesAt(slot, reservations, settings.stayMinutes);
  if (extraParty && extraParty > 0) parties.push(extraParty);

  const tableSizes = expandTables(settings.tables);
  if (tableSizes.length === 0) {
    const freeSeats = settings.totalSeats - parties.reduce((s, p) => s + p, 0);
    return { mode: 'seats', freeSeats, freeTables: 0, freeBySize: [], overbooked: freeSeats < 0 };
  }

  const { free, overflow } = seatParties(tableSizes, parties);
  return {
    mode: 'tables',
    freeSeats: free.reduce((s, x) => s + x, 0),
    freeTables: free.length,
    freeBySize: groupSizes(free),
    overbooked: overflow,
  };
}

/** Passt eine neue Gruppe mit `persons` Gästen noch zu dieser Uhrzeit? */
export function canSeat(
  slot: string,
  reservations: Occupant[],
  settings: CapacitySettings,
  persons: number,
): boolean {
  if (persons <= 0) return true;
  return !slotCapacity(slot, reservations, settings, persons).overbooked;
}

/** Farbstufe für die Anzeige. */
export function capacityLevel(cap: SlotCapacity, totalSeats: number): 'ok' | 'tight' | 'full' {
  if (cap.overbooked) return 'full';
  if (cap.mode === 'tables') {
    if (cap.freeTables === 0) return 'full';
    if (cap.freeTables <= 3) return 'tight';
    return 'ok';
  }
  if (cap.freeSeats <= 0) return 'full';
  if (cap.freeSeats <= Math.max(4, Math.round(totalSeats * 0.15))) return 'tight';
  return 'ok';
}
