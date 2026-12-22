-- =============================================================================
-- Jazyl — Миграция 032: поиск салонов на сайте
-- Выполните в Supabase Dashboard → SQL Editor
-- Требует: 001–031
--
-- На странице vibesales.kz/salony клиент ищет салон по названию, услуге и городу.
-- Салон попадает туда, только если владелец сам включил показ в кабинете
-- («Онлайн-запись» → «Поиск салонов») и выбрал город.
--
--   1. organizations: city — ключ города из public/js/org/constants.js
--      (например, 'almaty'), catalog_visible — показывать ли в поиске
--      (по умолчанию нет).
--   2. get_salon_catalog() — всё, что видит поиск: только включённые салоны,
--      где сейчас можно записаться, и только открытые поля (без телефона и id).
--      Вызывать её может только сервер.
-- Существующие данные не меняются. Безопасно запускать повторно.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Город и согласие на показ
-- -----------------------------------------------------------------------------
alter table public.organizations
  add column if not exists city text,
  add column if not exists catalog_visible boolean not null default false;

alter table public.organizations drop constraint if exists organizations_catalog_check;
alter table public.organizations
  add constraint organizations_catalog_check check (
    (city is null or city ~ '^[a-z][a-z-]{1,39}$')
    and (catalog_visible = false or city is not null)
  );

-- -----------------------------------------------------------------------------
-- 2. Каталог для поиска
-- -----------------------------------------------------------------------------
create or replace function public.get_salon_catalog()
returns table (
  slug          text,
  name          text,
  business_type text,
  city          text,
  address       text,
  logo_url      text,
  brand_color   text,
  services      text[]
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    o.slug,
    coalesce(nullif(trim(o.public_name), ''), o.name),
    o.business_type::text,
    o.city,
    o.address,
    o.logo_url,
    o.brand_color,
    bookable.services
  from public.organizations o
  -- Услуги, на которые можно записаться: включены, и их делает активный мастер
  cross join lateral (
    select array_agg(distinct s.name order by s.name) as services
    from public.services s
    join public.staff_services link on link.service_id = s.id
    join public.staff m on m.id = link.staff_id
    where s.organization_id = o.id
      and s.is_active
      and m.is_active
  ) bookable
  where o.catalog_visible
    and o.public_booking_enabled
    and bookable.services is not null
    and not exists (
      select 1
      from public.organization_subscriptions sub
      where sub.organization_id = o.id
        and sub.status = 'suspended'
    );
$$;

revoke all on function public.get_salon_catalog() from public, anon, authenticated;
grant execute on function public.get_salon_catalog() to service_role;

notify pgrst, 'reload schema';

commit;
