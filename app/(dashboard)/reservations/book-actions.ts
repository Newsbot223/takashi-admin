'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createClient } from '@/lib/supabase/server';
import { toFriendlyReservationError } from '@/lib/reservations/error-messages';

export type GuestSuggestion = { customerId: string; name: string; phone: string; visits: number };

const guestRowSchema = z.object({
  customer_id: z.string(),
  name: z.string().nullable(),
  phone: z.string().nullable(),
  visits: z.number().nullable(),
});

/** Stammgäste nach Name oder Telefonnummer (ab 2 Zeichen). */
export async function searchGuestsAction(query: string): Promise<GuestSuggestion[]> {
  if (query.trim().length < 2) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('search_reservation_guests', { p_query: query });
  if (error || !Array.isArray(data)) return [];
  return data.map((row) => {
    const r = guestRowSchema.parse(row);
    return { customerId: r.customer_id, name: r.name ?? '—', phone: r.phone ?? '', visits: r.visits ?? 0 };
  });
}

export type QuickReservationInput = {
  name: string;
  phone: string;
  date: string;
  time: string;
  persons: number;
  comment: string;
  walkIn: boolean;
};

export type QuickReservationResult = { ok: true } | { ok: false; error: string };

/**
 * Reservierung durch das Personal (Telefon oder Walk-in) — RPC
 * create_reservation_by_staff(): Telefon → „Bestätigt“, Walk-in → „Gast eingetroffen“.
 */
export async function createQuickReservationAction(
  input: QuickReservationInput,
): Promise<QuickReservationResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.time)) {
    return { ok: false, error: 'Datum oder Uhrzeit fehlt.' };
  }
  if (!Number.isInteger(input.persons) || input.persons < 1 || input.persons > 200) {
    return { ok: false, error: 'Bitte Anzahl der Gäste wählen.' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('create_reservation_by_staff', {
    p_name: input.name,
    p_phone: input.phone,
    p_date: input.date,
    p_time: input.time,
    p_persons: input.persons,
    p_comment: input.comment,
    p_walk_in: input.walkIn,
  });

  if (error) return { ok: false, error: toFriendlyReservationError(error.message) };

  revalidatePath('/reservations');
  revalidatePath('/dashboard');
  return { ok: true };
}

export type SaveSettingsResult = { ok: true } | { ok: false; error: string };

export async function saveReservationSettingsAction(
  totalSeats: number,
  stayMinutes: number,
): Promise<SaveSettingsResult> {
  if (!Number.isInteger(totalSeats) || totalSeats < 1 || totalSeats > 1000) {
    return { ok: false, error: 'Sitzplätze: Zahl zwischen 1 und 1000.' };
  }
  if (!Number.isInteger(stayMinutes) || stayMinutes < 15 || stayMinutes > 360) {
    return { ok: false, error: 'Aufenthaltsdauer: 15 bis 360 Minuten.' };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc('set_reservation_settings', {
    p_total_seats: totalSeats,
    p_stay_minutes: stayMinutes,
  });
  if (error) return { ok: false, error: toFriendlyReservationError(error.message) };
  revalidatePath('/reservations');
  return { ok: true };
}

/** Tischplan + Aufenthaltsdauer speichern (Sitzplätze werden daraus berechnet). */
export async function saveTablePlanAction(
  tables: { seats: number; count: number }[],
  stayMinutes: number,
): Promise<SaveSettingsResult> {
  const clean = tables.filter((t) => t.seats > 0 && t.count > 0);
  if (clean.some((t) => !Number.isInteger(t.seats) || t.seats > 50 || !Number.isInteger(t.count) || t.count > 200)) {
    return { ok: false, error: 'Tischgröße 1–50 Plätze, Anzahl 1–200.' };
  }
  if (!Number.isInteger(stayMinutes) || stayMinutes < 15 || stayMinutes > 360) {
    return { ok: false, error: 'Aufenthaltsdauer: 15 bis 360 Minuten.' };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc('set_reservation_tables', {
    p_tables: clean,
    p_stay_minutes: stayMinutes,
  });
  if (error) return { ok: false, error: toFriendlyReservationError(error.message) };
  revalidatePath('/reservations');
  return { ok: true };
}
