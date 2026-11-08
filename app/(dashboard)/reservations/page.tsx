import Link from 'next/link';
import { BookOpen, List } from 'lucide-react';

import { ReservationsSearch } from '@/components/reservations/reservations-search';
import { ReservationsStatusFilter } from '@/components/reservations/reservations-status-filter';
import { ReservationsSortToggle } from '@/components/reservations/reservations-sort-toggle';
import { ReservationsTable } from '@/components/reservations/reservations-table';
import { ReservationsPagination } from '@/components/reservations/reservations-pagination';
import { ReservationBook } from '@/components/reservations/reservation-book';
import { getReservationStatuses, getReservations } from '@/lib/reservations/queries';
import { getDayCounts, getReservationSettings, getReservationsForDay } from '@/lib/reservations/book';
import { berlinToday, isIsoDate } from '@/lib/reservations/hours';
import { cn } from '@/lib/utils';

type ReservationsPageProps = {
  searchParams: Promise<{ q?: string; status?: string; page?: string; sort?: string; view?: string; d?: string }>;
};

function ViewToggle({ view }: { view: 'buch' | 'liste' }) {
  const base = 'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors';
  return (
    <div className="bg-muted inline-flex rounded-lg p-1">
      <Link
        href="/reservations"
        className={cn(base, view === 'buch' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
      >
        <BookOpen className="size-4" /> Buch
      </Link>
      <Link
        href="/reservations?view=liste"
        className={cn(base, view === 'liste' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
      >
        <List className="size-4" /> Liste
      </Link>
    </div>
  );
}

export default async function ReservationsPage({ searchParams }: ReservationsPageProps) {
  const params = await searchParams;
  const view = params.view === 'liste' || params.q || params.status ? 'liste' : 'buch';

  if (view === 'buch') {
    const today = berlinToday();
    const date = isIsoDate(params.d) ? params.d : today;
    const [reservations, dayCounts, settings] = await Promise.all([
      getReservationsForDay(date),
      getDayCounts(date),
      getReservationSettings(),
    ]);

    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Reservierungen</h1>
          <ViewToggle view="buch" />
        </div>
        <ReservationBook
          date={date}
          today={today}
          reservations={reservations}
          dayCounts={dayCounts}
          settings={settings}
        />
      </div>
    );
  }

  const page = params.page ? Number(params.page) : 1;
  const sort = params.sort === 'desc' ? 'desc' : 'asc';

  const [statuses, { reservations, totalPages }] = await Promise.all([
    getReservationStatuses(),
    getReservations({ search: params.q, status: params.status, page, sort }),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reservierungen</h1>
          <p className="text-muted-foreground text-sm">Alle Tischreservierungen</p>
        </div>
        <ViewToggle view="liste" />
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <ReservationsSearch />
        <ReservationsStatusFilter statuses={statuses} />
        <ReservationsSortToggle sort={sort} search={params.q} status={params.status} />
      </div>

      <ReservationsTable reservations={reservations} search={params.q} status={params.status} />

      <ReservationsPagination
        page={page}
        totalPages={totalPages}
        search={params.q}
        status={params.status}
      />
    </div>
  );
}
