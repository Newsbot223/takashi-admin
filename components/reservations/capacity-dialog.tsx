'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { saveTablePlanAction } from '@/app/(dashboard)/reservations/book-actions';
import type { ReservationSettings } from '@/lib/reservations/book';

type CapacityDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: ReservationSettings;
};

type Row = { seats: string; count: string };

export function CapacityDialog({ open, onOpenChange, settings }: CapacityDialogProps) {
  const router = useRouter();
  const [isSaving, startSaving] = useTransition();
  const [rows, setRows] = useState<Row[]>(() =>
    settings.tables.length > 0
      ? settings.tables.map((t) => ({ seats: String(t.seats), count: String(t.count) }))
      : [{ seats: '2', count: '' }, { seats: '4', count: '' }],
  );
  const [stay, setStay] = useState(String(settings.stayMinutes));
  const [error, setError] = useState<string | null>(null);

  const parsed = rows
    .map((r) => ({ seats: Number(r.seats), count: Number(r.count) }))
    .filter((r) => r.seats > 0 && r.count > 0);
  const totalTables = parsed.reduce((n, r) => n + r.count, 0);
  const totalSeats = parsed.reduce((n, r) => n + r.seats * r.count, 0);

  function update(i: number, field: keyof Row, value: string) {
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, [field]: value.replace(/\D/g, '').slice(0, 3) } : r)));
  }

  function save() {
    setError(null);
    if (parsed.length === 0) {
      setError('Bitte mindestens einen Tisch eintragen.');
      return;
    }
    // Gleiche Tischgrößen zusammenfassen.
    const merged = new Map<number, number>();
    for (const r of parsed) merged.set(r.seats, (merged.get(r.seats) ?? 0) + r.count);
    const tables = [...merged.entries()].sort((a, b) => a[0] - b[0]).map(([seats, count]) => ({ seats, count }));

    startSaving(async () => {
      const result = await saveTablePlanAction(tables, Number(stay));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success('Tischplan gespeichert');
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Tische und Kapazität</DialogTitle>
          <DialogDescription>
            Jede Reservierung belegt den kleinsten passenden Tisch (große Gruppen mehrere Tische) – daraus
            ergibt sich, wie viele Tische zu jeder Uhrzeit frei sind.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="space-y-2">
            <div className="text-muted-foreground grid grid-cols-[1fr_1fr_auto] gap-2 text-xs">
              <span>Plätze pro Tisch</span>
              <span>Anzahl Tische</span>
              <span className="w-9" />
            </div>
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                <Input
                  inputMode="numeric"
                  aria-label="Plätze pro Tisch"
                  value={r.seats}
                  onChange={(e) => update(i, 'seats', e.target.value)}
                />
                <Input
                  inputMode="numeric"
                  aria-label="Anzahl Tische"
                  value={r.count}
                  onChange={(e) => update(i, 'count', e.target.value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Zeile entfernen"
                  onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRows((prev) => [...prev, { seats: '', count: '' }])}
            >
              <Plus /> Tischgröße
            </Button>
            <p className="text-sm">
              Gesamt: <span className="font-medium">{totalTables} Tische</span> ·{' '}
              <span className="font-medium">{totalSeats} Plätze</span>
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cap-stay">Durchschnittliche Aufenthaltsdauer (Minuten)</Label>
            <Input
              id="cap-stay"
              inputMode="numeric"
              value={stay}
              onChange={(e) => setStay(e.target.value.replace(/\D/g, ''))}
            />
          </div>
          {error && <p className="text-destructive text-sm">{error}</p>}
          <div className="flex justify-end">
            <Button type="submit" disabled={isSaving}>
              {isSaving ? 'Speichert…' : 'Speichern'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
