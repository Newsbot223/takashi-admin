-- Reservierungsbuch: schnelle Reservierung durch Personal, Gäste-Suche, Kapazität.

create table if not exists public.reservation_settings (
  id           int primary key default 1 check (id = 1),
  total_seats  int not null default 40 check (total_seats between 1 and 1000),
  stay_minutes int not null default 90 check (stay_minutes between 15 and 360),
  updated_at   timestamptz not null default now()
);
comment on table public.reservation_settings is
  'Eine Zeile (id=1): Sitzplätze gesamt + Aufenthaltsdauer, daraus berechnet das Admin-Buch die freien Plätze pro Uhrzeit. Schreiben nur über set_reservation_settings().';

insert into public.reservation_settings (id) values (1) on conflict (id) do nothing;

alter table public.reservation_settings enable row level security;
drop policy if exists reservation_settings_staff_read on public.reservation_settings;
create policy reservation_settings_staff_read on public.reservation_settings
  for select to authenticated using (public.is_staff());
grant select on public.reservation_settings to authenticated;

create or replace function public.set_reservation_settings(p_total_seats int, p_stay_minutes int)
returns public.reservation_settings
language plpgsql security definer set search_path to 'public'
as $$
declare v public.reservation_settings;
begin
  if not public.is_staff() then
    raise exception 'Not authorized to change reservation settings';
  end if;
  update public.reservation_settings
     set total_seats = p_total_seats, stay_minutes = p_stay_minutes, updated_at = now()
   where id = 1
  returning * into v;
  return v;
end;
$$;

-- Reservierung durch Personal (Telefon / Walk-in).
-- Telefon: Status 'confirmed'. Walk-in: Status 'arrived'.
-- Telefonnummer ist hier optional; ohne Nummer wird ein Gast mit phone = '' angelegt.
create or replace function public.create_reservation_by_staff(
  p_name text, p_phone text, p_date text, p_time text,
  p_persons int, p_comment text, p_walk_in boolean default false
)
returns public.reservations
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_name     text := nullif(trim(coalesce(p_name, '')), '');
  v_phone    text := nullif(trim(coalesce(p_phone, '')), '');
  v_digits   text;
  v_customer uuid;
  v_res      public.reservations;
begin
  if not public.is_staff() then
    raise exception 'Not authorized to create reservations';
  end if;
  if p_persons is null or p_persons <= 0 then
    raise exception 'Persons must be greater than zero';
  end if;
  if v_name is null and v_phone is null and not coalesce(p_walk_in, false) then
    raise exception 'Name or phone is required';
  end if;

  if v_phone is not null then
    v_digits := regexp_replace(v_phone, '\D', '', 'g');
    if v_digits <> '' then
      select id into v_customer
        from public.customers
       where regexp_replace(phone, '\D', '', 'g') = v_digits
       order by created_at
       limit 1;
    end if;
    if v_customer is null then
      insert into public.customers (name, phone)
      values (coalesce(v_name, 'Gast'), v_phone)
      returning id into v_customer;
    end if;
  else
    insert into public.customers (name, phone)
    values (coalesce(v_name, 'Walk-in'), '')
    returning id into v_customer;
  end if;

  insert into public.reservations (customer_id, date, time, persons, comment, lang, status)
  values (
    v_customer, p_date::date, p_time::time, p_persons, nullif(trim(coalesce(p_comment, '')), ''), 'de',
    case when coalesce(p_walk_in, false) then 'arrived' else 'confirmed' end
  )
  returning * into v_res;

  -- Trigger hat den Eintrag als 'system' geschrieben — dem Mitarbeiter zuordnen.
  update public.reservation_status_history
     set changed_by = auth.uid(), source = 'admin_panel'
   where reservation_id = v_res.id;

  return v_res;
end;
$$;

-- Schnellsuche nach Stammgästen (Name oder Telefon) für das Hinzufügen-Fenster.
create or replace function public.search_reservation_guests(p_query text)
returns table (customer_id uuid, name text, phone text, visits int)
language plpgsql stable security definer set search_path to 'public'
as $$
declare
  q      text := trim(coalesce(p_query, ''));
  digits text := regexp_replace(q, '\D', '', 'g');
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if length(q) < 2 then
    return;
  end if;

  return query
  select c.id, coalesce(c.display_name, c.name), c.phone,
         (select count(*)::int from public.reservations r
           where r.customer_id = c.id and r.status <> 'cancelled')
    from public.customers c
   where c.phone <> ''
     and (
       (length(digits) >= 3 and regexp_replace(c.phone, '\D', '', 'g') like '%' || digits || '%')
       or (length(digits) < 3 and coalesce(c.display_name, c.name) ilike '%' || q || '%')
     )
   order by 4 desc, 2
   limit 6;
end;
$$;

revoke all on function public.set_reservation_settings(int, int) from public, anon;
revoke all on function public.create_reservation_by_staff(text, text, text, text, int, text, boolean) from public, anon;
revoke all on function public.search_reservation_guests(text) from public, anon;
grant execute on function public.set_reservation_settings(int, int) to authenticated;
grant execute on function public.create_reservation_by_staff(text, text, text, text, int, text, boolean) to authenticated;
grant execute on function public.search_reservation_guests(text) to authenticated;
