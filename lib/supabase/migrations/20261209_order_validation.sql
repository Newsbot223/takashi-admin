-- Sicherheit: Bestellungen von der Website serverseitig prüfen (09.12.2026).
-- Anlass: Test-Bestellung TK-00268 mit erfundenem Artikel „Test“ für 0,00 €.
--  * jeder Artikel muss in menu_items existieren (gleiche Kategorie + Name)
--  * Stückpreis darf nicht unter dem Menüpreis liegen (Basispreis aus price_label)
--  * Menge 1–50, höchstens 60 Positionen
--  * Zeilensumme, Zwischensumme und Gesamtbetrag rechnet die Datenbank selbst
--  * Liefergebühr: Abholung 0 €, Lieferung 0–10 €
--  * unsichtbare / richtungsumkehrende Zeichen werden aus Texten entfernt
--  * Bremse: höchstens 3 Bestellungen pro Telefonnummer in 10 Minuten
--    und höchstens 20 Bestellungen insgesamt in 5 Minuten

create or replace function public.clean_web_text(p text, p_max int default 500)
returns text
language sql immutable
set search_path to 'public'
as $$
  select nullif(left(btrim(regexp_replace(
           coalesce(p, ''),
           '[\x00-\x09\x0B-\x1F\x7F​-‏‪-‮⁠-⁩﻿]',
           '', 'g')), p_max), '')
$$;

create or replace function public.create_order_from_website(
  p_customer_name text, p_customer_phone text, p_customer_email text, p_order_type text,
  p_delivery_address text, p_delivery_zone text, p_delivery_lat numeric, p_delivery_lng numeric,
  p_subtotal numeric, p_delivery_fee numeric, p_total numeric, p_payment_method text,
  p_comment text, p_lang text, p_estimated_time text, p_items jsonb,
  p_requested_time text default null
)
returns public.orders
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_customer_id uuid;
  v_order       public.orders;
  v_item        jsonb;
  v_name        text := public.clean_web_text(p_customer_name, 80);
  v_phone       text := public.clean_web_text(p_customer_phone, 40);
  v_email       text := public.clean_web_text(p_customer_email, 120);
  v_digits      text;
  v_cat         text;
  v_item_name   text;
  v_qty         int;
  v_price       numeric;
  v_base        numeric;
  v_subtotal    numeric := 0;
  v_fee         numeric := coalesce(p_delivery_fee, 0);
  v_lines       jsonb := '[]'::jsonb;
begin
  if p_order_type not in ('delivery', 'pickup') then
    raise exception 'Invalid order_type: %', p_order_type;
  end if;
  if v_name is null then
    raise exception 'Customer name is required';
  end if;
  if v_phone is null then
    raise exception 'Customer phone is required';
  end if;
  v_digits := regexp_replace(v_phone, '\D', '', 'g');
  if length(v_digits) < 6 then
    raise exception 'Customer phone is invalid';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Order must contain at least one item';
  end if;
  if jsonb_array_length(p_items) > 60 then
    raise exception 'Too many items';
  end if;

  -- Bremse gegen Massen-/Spam-Bestellungen
  if (select count(*) from public.orders o join public.customers c on c.id = o.customer_id
       where o.created_at > now() - interval '10 minutes'
         and regexp_replace(c.phone, '\D', '', 'g') = v_digits) >= 3 then
    raise exception 'Too many orders from this phone number, please wait a few minutes';
  end if;
  if (select count(*) from public.orders where created_at > now() - interval '5 minutes') >= 20 then
    raise exception 'Too many orders right now, please try again in a few minutes';
  end if;

  -- Artikel gegen die Speisekarte prüfen, Preise serverseitig rechnen
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_cat       := v_item->>'category';
    v_item_name := btrim(coalesce(v_item->>'name', ''));
    begin
      v_qty   := (v_item->>'qty')::int;
      v_price := round((v_item->>'unitPrice')::numeric, 2);
    exception when others then
      raise exception 'Invalid item: %', left(v_item_name, 60);
    end;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      raise exception 'Invalid quantity for %', left(v_item_name, 60);
    end if;

    select min(nullif(regexp_replace(m.price_label, '[^0-9.]', '', 'g'), '')::numeric)
      into v_base
      from public.menu_items m
     where m.active
       and m.cat = v_cat
       and (lower(m.name_de) = lower(v_item_name)
            or m.name_de in (select a.name_de from public.menu_item_aliases a
                              where a.cat = v_cat and lower(a.alias) = lower(v_item_name)));

    if v_base is null then
      raise exception 'Unknown menu item: % (%)', left(v_item_name, 60), left(coalesce(v_cat, '-'), 30);
    end if;
    if v_price is null or v_price < v_base then
      raise exception 'Invalid price for %', left(v_item_name, 60);
    end if;

    v_subtotal := v_subtotal + v_qty * v_price;
    v_lines := v_lines || jsonb_build_object(
      'name', v_item_name,
      'variant', public.clean_web_text(v_item->>'variant', 120),
      'comment', public.clean_web_text(v_item->>'comment', 300),
      'qty', v_qty, 'price', v_price, 'line', round(v_qty * v_price, 2), 'cat', v_cat);
  end loop;

  if p_order_type = 'pickup' then
    v_fee := 0;
  elsif v_fee < 0 or v_fee > 10 then
    raise exception 'Invalid delivery fee';
  end if;

  v_customer_id := public.find_or_create_customer(v_name, v_phone, v_email);

  insert into public.orders (
    customer_id, order_type, delivery_address, delivery_zone,
    delivery_lat, delivery_lng, subtotal, delivery_fee, total,
    payment_method, comment, lang, estimated_time, requested_time
  )
  values (
    v_customer_id, p_order_type, public.clean_web_text(p_delivery_address, 300), public.clean_web_text(p_delivery_zone, 80),
    p_delivery_lat, p_delivery_lng, round(v_subtotal, 2), v_fee, round(v_subtotal + v_fee, 2),
    public.clean_web_text(p_payment_method, 80), public.clean_web_text(p_comment, 1000),
    coalesce(p_lang, 'de'), public.clean_web_text(p_estimated_time, 40), public.clean_web_text(p_requested_time, 40)
  )
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(v_lines) loop
    insert into public.order_items (order_id, name, variant, comment, qty, unit_price, line_total, category)
    values (
      v_order.id, v_item->>'name', v_item->>'variant', v_item->>'comment',
      (v_item->>'qty')::int, (v_item->>'price')::numeric, (v_item->>'line')::numeric, v_item->>'cat'
    );
  end loop;

  return v_order;
end;
$function$;

-- Hilfsfunktion nur intern; Bestellfunktion bleibt für die Website (anon) aufrufbar.
revoke all on function public.clean_web_text(text, int) from public, anon, authenticated;

-- Reservierungen: dieselbe Textbereinigung + Bremse
create or replace function public.create_reservation_from_website(
  p_customer_name text, p_customer_phone text, p_customer_email text,
  p_date text, p_time text, p_persons integer, p_comment text, p_lang text
)
returns public.reservations
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_customer_id uuid;
  v_reservation public.reservations;
  v_name   text := public.clean_web_text(p_customer_name, 80);
  v_phone  text := public.clean_web_text(p_customer_phone, 40);
  v_digits text;
begin
  if v_name is null then
    raise exception 'Customer name is required';
  end if;
  if v_phone is null then
    raise exception 'Customer phone is required';
  end if;
  v_digits := regexp_replace(v_phone, '\D', '', 'g');
  if length(v_digits) < 6 then
    raise exception 'Customer phone is invalid';
  end if;
  if p_persons is null or p_persons <= 0 or p_persons > 100 then
    raise exception 'Persons must be greater than zero';
  end if;
  if (select count(*) from public.reservations r join public.customers c on c.id = r.customer_id
       where r.created_at > now() - interval '10 minutes'
         and regexp_replace(c.phone, '\D', '', 'g') = v_digits) >= 3 then
    raise exception 'Too many reservations from this phone number, please wait a few minutes';
  end if;
  if (select count(*) from public.reservations where created_at > now() - interval '5 minutes') >= 20 then
    raise exception 'Too many reservations right now, please try again in a few minutes';
  end if;

  v_customer_id := public.find_or_create_customer(v_name, v_phone, public.clean_web_text(p_customer_email, 120));

  insert into public.reservations (customer_id, date, time, persons, comment, lang)
  values (v_customer_id, p_date::date, p_time::time, p_persons,
          public.clean_web_text(p_comment, 1000), coalesce(p_lang, 'de'))
  returning * into v_reservation;

  return v_reservation;
end;
$function$;

-- Interne Funktionen, die die Website nie direkt braucht, für anonyme Aufrufer sperren.
revoke execute on function public.cleanup_old_reservations() from public, anon, authenticated;
revoke execute on function public.find_or_create_customer(text, text, text) from public, anon, authenticated;

-- Namens-Aliase (DE/EN/RU) Takashi
create table if not exists public.menu_item_aliases (
  cat text not null, alias text not null, name_de text not null,
  primary key (cat, alias)
);
comment on table public.menu_item_aliases is 'Namen aus dem Website-Warenkorb (DE/EN/RU) -> deutscher Name in menu_items. Quelle: lib/menu/dish-names.ts der Admin. Fuer die Pruefung in create_order_from_website.';
alter table public.menu_item_aliases enable row level security;
revoke all on public.menu_item_aliases from anon, authenticated;
truncate public.menu_item_aliases;
insert into public.menu_item_aliases (cat, alias, name_de) values
('mittagskarte','Curry-Sauce','Curry-Sauce'),
('mittagskarte','Curry Sauce','Curry-Sauce'),
('mittagskarte','Соус карри','Curry-Sauce'),
('mittagskarte','Teriyaki-Sauce','Teriyaki-Sauce'),
('mittagskarte','Teriyaki Sauce','Teriyaki-Sauce'),
('mittagskarte','Соус терияки','Teriyaki-Sauce'),
('mittagskarte','Erdnuss-Sauce','Erdnuss-Sauce'),
('mittagskarte','Peanut Sauce','Erdnuss-Sauce'),
('mittagskarte','Арахисовый соус','Erdnuss-Sauce'),
('mittagskarte','Mango-Sauce','Mango-Sauce'),
('mittagskarte','Mango Sauce','Mango-Sauce'),
('mittagskarte','Соус манго','Mango-Sauce'),
('mittagskarte','Lemongrass','Lemongrass'),
('mittagskarte','Лемонграсс','Lemongrass'),
('mittagskarte','Pho Suppe','Pho Suppe'),
('mittagskarte','Pho Soup','Pho Suppe'),
('mittagskarte','Суп Фо','Pho Suppe'),
('mittagskarte','Ramen Suppe','Ramen Suppe'),
('mittagskarte','Ramen Soup','Ramen Suppe'),
('mittagskarte','Суп Рамен','Ramen Suppe'),
('mittagskarte','Green Bowl','Green Bowl'),
('mittagskarte','Gebratene Reisbandnudeln','Gebratene Reisbandnudeln'),
('mittagskarte','Fried Rice Noodles','Gebratene Reisbandnudeln'),
('mittagskarte','Жареная рисовая лапша','Gebratene Reisbandnudeln'),
('mittagskarte','Maki Set','Maki Set'),
('mittagskarte','Inside-Out Set','Inside-Out Set'),
('mittagskarte','Tempura Set','Tempura Set'),
('vorspeise','Crystal Rolls','Crystal Rolls'),
('vorspeise','Edamame','Edamame'),
('vorspeise','Vietnamesische Frühlingsrolle','Vietnamesische Frühlingsrolle'),
('vorspeise','Vietnamese Spring Roll','Vietnamesische Frühlingsrolle'),
('vorspeise','Вьетнамский спринг-ролл','Vietnamesische Frühlingsrolle'),
('vorspeise','Vegetarische Frühlingsrolle','Vegetarische Frühlingsrolle'),
('vorspeise','Vegetarian Spring Roll','Vegetarische Frühlingsrolle'),
('vorspeise','Вегетарианский спринг-ролл','Vegetarische Frühlingsrolle'),
('vorspeise','Crispy Baby','Crispy Baby'),
('vorspeise','Ha Cao','Ha Cao'),
('vorspeise','Veggi Gyoza','Veggi Gyoza'),
('vorspeise','Lachs Tatar','Lachs Tatar'),
('vorspeise','Salmon Tartare','Lachs Tatar'),
('vorspeise','Тартар из лосося','Lachs Tatar'),
('vorspeise','Mixed Tapas','Mixed Tapas'),
('vorspeise','Miso Suppe','Miso Suppe'),
('vorspeise','Miso Soup','Miso Suppe'),
('vorspeise','Мисо-суп','Miso Suppe'),
('vorspeise','Thai Suppe','Thai Suppe'),
('vorspeise','Thai Soup','Thai Suppe'),
('vorspeise','Тайский суп','Thai Suppe'),
('vorspeise','Seetang Salat','Seetang Salat'),
('vorspeise','Seaweed Salad','Seetang Salat'),
('vorspeise','Салат из водорослей','Seetang Salat'),
('vorspeise','Mix Salat','Mix Salat'),
('vorspeise','Mixed Salad','Mix Salat'),
('vorspeise','Микс-салат','Mix Salat'),
('hauptreis','Hokkaido Curry','Hokkaido Curry'),
('hauptreis','Pilzgarten','Pilzgarten'),
('hauptreis','Mushroom Garden','Pilzgarten'),
('hauptreis','Грибной сад','Pilzgarten'),
('hauptreis','Erdnuss Sauce','Erdnuss Sauce'),
('hauptreis','Peanut Sauce','Erdnuss Sauce'),
('hauptreis','Арахисовый соус','Erdnuss Sauce'),
('hauptreis','Teriyaki Sauce','Teriyaki Sauce'),
('hauptnudeln','Lemongrass Chicken','Lemongrass Chicken'),
('hauptnudeln','Lemongrass Beef','Lemongrass Beef'),
('hauptnudeln','Takashi Udon','Takashi Udon'),
('hauptnudeln','Pho Suppe','Pho Suppe'),
('hauptnudeln','Pho Soup','Pho Suppe'),
('hauptnudeln','Суп фо','Pho Suppe'),
('pokebowl','Green Bowl','Green Bowl'),
('pokebowl','Spicy Salmon Bowl','Spicy Salmon Bowl'),
('pokebowl','Spicy Tuna Bowl','Spicy Tuna Bowl'),
('pokebowl','Chicken Bowl','Chicken Bowl'),
('fisch','Lachs Takashi','Lachs Takashi'),
('fisch','Salmon Takashi','Lachs Takashi'),
('fisch','Лосось Такаши','Lachs Takashi'),
('fisch','Best Ocean','Best Ocean'),
('fisch','Magugo Power','Magugo Power'),
('kinder','Pommes','Pommes'),
('kinder','French Fries','Pommes'),
('kinder','Картофель фри','Pommes'),
('kinder','Asiatische Chips','Asiatische Chips'),
('kinder','Asian Chips','Asiatische Chips'),
('kinder','Азиатские чипсы','Asiatische Chips'),
('kinder','Japanische Chicken Nuggets','Japanische Chicken Nuggets'),
('kinder','Japanese Chicken Nuggets','Japanische Chicken Nuggets'),
('kinder','Японские куриные наггетсы','Japanische Chicken Nuggets'),
('kinder','Booba','Booba'),
('kinder','Crazy Chicken','Crazy Chicken'),
('maki','Sake','Sake'),
('maki','Саке','Sake'),
('maki','Tekka','Tekka'),
('maki','Текка','Tekka'),
('maki','Ebi Tempura','Ebi Tempura'),
('maki','Эби темпура','Ebi Tempura'),
('maki','Avocado','Avocado'),
('maki','Авокадо','Avocado'),
('maki','Kappa','Kappa'),
('maki','Каппа','Kappa'),
('maki','Butterfisch','Butterfisch'),
('maki','Butterfish','Butterfisch'),
('maki','Масляная рыба','Butterfisch'),
('nigiri','Sake','Sake'),
('nigiri','Саке','Sake'),
('nigiri','Tuna','Tuna'),
('nigiri','Тунец','Tuna'),
('nigiri','Ebi','Ebi'),
('nigiri','Эби','Ebi'),
('nigiri','Anago','Anago'),
('nigiri','Анаго','Anago'),
('nigiri','Aburi Tuna','Aburi Tuna'),
('nigiri','Абури тунец','Aburi Tuna'),
('nigiri','Aburi Sake','Aburi Sake'),
('nigiri','Абури саке','Aburi Sake'),
('nigiri','Jakobsmuscheln','Jakobsmuscheln'),
('nigiri','Scallops','Jakobsmuscheln'),
('nigiri','Морские гребешки','Jakobsmuscheln'),
('insideout','Alaska I.O','Alaska I.O'),
('insideout','Аляска I.O','Alaska I.O'),
('insideout','Maguro I.O','Maguro I.O'),
('insideout','Магуро I.O','Maguro I.O'),
('insideout','Ebi Tempura I.O','Ebi Tempura I.O'),
('insideout','Эби темпура I.O','Ebi Tempura I.O'),
('insideout','Vegetarisch I.O','Vegetarisch I.O'),
('insideout','Vegetarian I.O','Vegetarisch I.O'),
('insideout','Вегетарианский I.O','Vegetarisch I.O'),
('insideout','California I.O','California I.O'),
('insideout','Калифорния I.O','California I.O'),
('insideout','Hotategai I.O','Hotategai I.O'),
('insideout','Хотатегай I.O','Hotategai I.O'),
('insideout','Anago I.O','Anago I.O'),
('insideout','Анаго I.O','Anago I.O'),
('specialroll','Crispy Tiger','Crispy Tiger'),
('specialroll','Sakura Sake','Sakura Sake'),
('specialroll','Nekojita','Nekojita'),
('specialroll','Butterfly','Butterfly'),
('specialroll','Futo Maki (5 Stk.)','Futo Maki (5 Stk.)'),
('specialroll','Futo Maki (5 pcs.)','Futo Maki (5 Stk.)'),
('specialroll','Футомаки (5 шт.)','Futo Maki (5 Stk.)'),
('specialroll','Red Line','Red Line'),
('bigroll','Salmon Tempura','Salmon Tempura'),
('bigroll','Tuna Tempura','Tuna Tempura'),
('bigroll','Tempura Big Roll','Tempura Big Roll'),
('bigroll','Veggie Crunchy','Veggie Crunchy'),
('sashimi','Salmon','Salmon'),
('sashimi','Лосось','Salmon'),
('sashimi','Aburi Salmon','Aburi Salmon'),
('sashimi','Абури лосось','Aburi Salmon'),
('sashimi','Tuna','Tuna'),
('sashimi','Тунец','Tuna'),
('sashimi','Butterfisch','Butterfisch'),
('sashimi','Butterfish','Butterfisch'),
('sashimi','Масляная рыба','Butterfisch'),
('sashimi','Moriawase','Moriawase'),
('sashimi','Мориавасэ','Moriawase'),
('sushiset','Veggie Set 1','Veggie Set 1'),
('sushiset','Veggie Set 2','Veggie Set 2'),
('sushiset','Maki Colour','Maki Colour'),
('sushiset','Salmon''s Love','Salmon''s Love'),
('sushiset','Takashi 1','Takashi 1'),
('sushiset','Takashi 2','Takashi 2'),
('sushiset','Tempura Big Roll Set','Tempura Big Roll Set'),
('sushiset','Couple Set','Couple Set'),
('sushiset','Takashi 3','Takashi 3'),
('sushiset','Takashi 4','Takashi 4'),
('dessert','Sesam Bällchen','Sesam Bällchen'),
('dessert','Sesame Balls','Sesam Bällchen'),
('dessert','Кунжутные шарики','Sesam Bällchen'),
('dessert','Überraschungs-Dessert','Überraschungs-Dessert'),
('dessert','Surprise Dessert','Überraschungs-Dessert'),
('dessert','Десерт-сюрприз','Überraschungs-Dessert'),
('dessert','Eis','Eis'),
('dessert','Ice Cream','Eis'),
('dessert','Мороженое','Eis'),
('dessert','Panna Cotta','Panna Cotta')
on conflict do nothing;
