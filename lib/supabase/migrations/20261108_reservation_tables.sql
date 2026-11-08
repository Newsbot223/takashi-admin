-- Tischplan für die Kapazitätsberechnung im Reservierungsbuch.
-- tables = [{"seats": 2, "count": 12}, {"seats": 4, "count": 8}, ...]
-- Leer = Berechnung nur nach Sitzplätzen (total_seats).

alter table public.reservation_settings
  add column if not exists tables jsonb not null default '[]'::jsonb;

create or replace function public.set_reservation_tables(p_tables jsonb, p_stay_minutes int)
returns public.reservation_settings
language plpgsql security definer set search_path to 'public'
as $$
declare
  v       public.reservation_settings;
  v_seats int;
begin
  if not public.is_staff() then
    raise exception 'Not authorized to change reservation settings';
  end if;
  if jsonb_typeof(p_tables) <> 'array' then
    raise exception 'Invalid table plan';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_tables) t
     where jsonb_typeof(t->'seats') <> 'number' or jsonb_typeof(t->'count') <> 'number'
        or (t->>'seats')::int not between 1 and 50 or (t->>'count')::int not between 1 and 200
  ) then
    raise exception 'Invalid table plan';
  end if;

  select coalesce(sum((t->>'seats')::int * (t->>'count')::int), 0)::int
    into v_seats from jsonb_array_elements(p_tables) t;

  update public.reservation_settings
     set tables       = p_tables,
         total_seats  = case when v_seats > 0 then least(v_seats, 1000) else total_seats end,
         stay_minutes = p_stay_minutes,
         updated_at   = now()
   where id = 1
  returning * into v;
  return v;
end;
$$;

revoke all on function public.set_reservation_tables(jsonb, int) from public, anon;
grant execute on function public.set_reservation_tables(jsonb, int) to authenticated;
