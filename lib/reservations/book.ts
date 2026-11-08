import { z } from 'zod';

import { createClient } from '@/lib/supabase/server';
import { addDays } from '@/lib/reservations/hours';

export type BookReservation = {
  id: string;
  time: string; // HH:MM
  persons: number;
  status: string;
  comment: string | null;
  createdAt: string;
  customerName: string;
  customerPhone: string;
};

export type BookDayCount = { date: string; reservations: number; guests: number };

export type ReservationSettings = {
  totalSeats: number;
  stayMinutes: number;
  /** Tischplan, z. B. [{ seats: 2, count: 12 }]; leer = nur nach Sitzplätzen rechnen. */
  tables: { seats: number; count: number }[];
};

const dayRowSchema = z.object({
  id: z.string(),
  time: z.string(),
  persons: z.number(),
  status: z.string(),
  comment: z.string().nullable(),
  created_at: z.string(),
  customers: z.object({ name: z.string().nullable(), phone: z.string().nullable() }).nullable(),
});

const countRowSchema = z.object({ date: z.string(), persons: z.number() });

const settingsSchema = z.object({
  total_seats: z.number(),
  stay_minutes: z.number(),
  tables: z
    .array(z.object({ seats: z.number().int().positive(), count: z.number().int().positive() }))
    .catch([]),
});

export const DEFAULT_SETTINGS: ReservationSettings = { totalSeats: 40, stayMinutes: 90, tables: [] };

/** Alle Reservierungen eines Tages, nach Uhrzeit sortiert (stornierte inklusive). */
export async function getReservationsForDay(date: string): Promise<BookReservation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('reservations')
    .select('id, time, persons, status, comment, created_at, customers(name:display_name, phone)')
    .eq('date', date)
    .order('time', { ascending: true })
    .order('created_at', { ascending: true });

  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const r = dayRowSchema.parse(row);
    return {
      id: r.id,
      time: r.time.slice(0, 5),
      persons: r.persons,
      status: r.status,
      comment: r.comment,
      createdAt: r.created_at,
      customerName: r.customers?.name || '—',
      customerPhone: r.customers?.phone || '',
    };
  });
}

/** Anzahl Reservierungen/Gäste pro Tag rund um `center` (ohne stornierte). */
export async function getDayCounts(center: string, before = 3, after = 3): Promise<BookDayCount[]> {
  const from = addDays(center, -before);
  const to = addDays(center, after);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('reservations')
    .select('date, persons')
    .gte('date', from)
    .lte('date', to)
    .neq('status', 'cancelled');

  if (error) throw new Error(error.message);

  const map = new Map<string, BookDayCount>();
  for (let i = -before; i <= after; i++) {
    const d = addDays(center, i);
    map.set(d, { date: d, reservations: 0, guests: 0 });
  }
  for (const row of data ?? []) {
    const r = countRowSchema.parse(row);
    const entry = map.get(r.date);
    if (entry) {
      entry.reservations += 1;
      entry.guests += r.persons;
    }
  }
  return [...map.values()];
}

export async function getReservationSettings(): Promise<ReservationSettings> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('reservation_settings')
    .select('total_seats, stay_minutes, tables')
    .eq('id', 1)
    .maybeSingle();

  if (error || !data) return DEFAULT_SETTINGS;
  const s = settingsSchema.parse(data);
  return {
    totalSeats: s.total_seats,
    stayMinutes: s.stay_minutes,
    tables: [...s.tables].sort((a, b) => a.seats - b.seats),
  };
}
