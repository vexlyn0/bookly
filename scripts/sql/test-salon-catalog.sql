-- Сценарии миграции 032 (поиск салонов на сайте)
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000321', 'catalog-1@test.kz'),
  ('00000000-0000-0000-0000-000000000322', 'catalog-2@test.kz');

-- В Supabase у authenticated есть права на таблицу по умолчанию; в тестовой базе выдаём явно
grant update on public.organizations to authenticated;

do $$
declare
  v_org uuid;
  v_slug text;
  v_service uuid;
  v_off_service uuid;
  v_staff uuid;
  v_row record;
  v_failed boolean;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000322', false);
  perform public.create_organization('Чужой салон 032', 'beauty_salon');

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000321', false);
  v_org := (public.create_organization('Салон 032', 'nail_studio')->>'id')::uuid;
  update public.organizations
    set public_booking_enabled = true, public_name = 'Aru Nails', address = 'Абая 10', phone = '+7 701 000 00 00'
    where id = v_org;
  select slug into v_slug from public.organizations where id = v_org;

  -- Без согласия салона в поиске нет
  assert (select catalog_visible from public.organizations where id = v_org) = false, 'hidden by default';

  -- Включить показ без города нельзя, вписать произвольный текст вместо города — тоже
  begin
    update public.organizations set catalog_visible = true where id = v_org;
    v_failed := false;
  exception when check_violation then
    v_failed := true;
  end;
  assert v_failed, 'city is required';
  begin
    update public.organizations set city = 'г. Алматы' where id = v_org;
    v_failed := false;
  exception when check_violation then
    v_failed := true;
  end;
  assert v_failed, 'city must be a key';

  -- Владелец включает из кабинета (роль браузера)
  set local role authenticated;
  update public.organizations set city = 'almaty', catalog_visible = true where id = v_org;
  reset role;
  assert (select catalog_visible from public.organizations where id = v_org), 'owner can opt in';

  -- Записаться ещё не к кому — в поиске нет
  assert not exists (select 1 from public.get_salon_catalog() c where c.slug = v_slug), 'not bookable yet';

  insert into public.services (organization_id, name, duration_minutes) values (v_org, 'Маникюр', 60) returning id into v_service;
  insert into public.services (organization_id, name, duration_minutes, is_active) values (v_org, 'Старая услуга', 60, false) returning id into v_off_service;
  insert into public.staff (organization_id, name) values (v_org, 'Мастер') returning id into v_staff;
  insert into public.staff_services (staff_id, service_id, organization_id)
    values (v_staff, v_service, v_org), (v_staff, v_off_service, v_org);

  select * into v_row from public.get_salon_catalog() c where c.slug = v_slug;
  assert v_row.name = 'Aru Nails', 'public name: ' || coalesce(v_row.name, 'null');
  assert v_row.city = 'almaty' and v_row.business_type = 'nail_studio', 'city and type';
  assert v_row.services = array['Маникюр'], 'only active services';

  -- Чужой владелец выключить не может
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000322', false);
  set local role authenticated;
  update public.organizations set catalog_visible = false where id = v_org;
  reset role;
  assert (select catalog_visible from public.organizations where id = v_org), 'other owner cannot change it';

  -- Каталог вызывает только сервер
  set local role authenticated;
  begin
    perform * from public.get_salon_catalog();
    v_failed := false;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  reset role;
  assert v_failed, 'browser role cannot call the function';

  -- Мастер ушёл, запись выключена, салон заблокирован, владелец передумал — из поиска пропадает
  update public.staff set is_active = false where id = v_staff;
  assert not exists (select 1 from public.get_salon_catalog() c where c.slug = v_slug), 'no active staff';
  update public.staff set is_active = true where id = v_staff;

  update public.organizations set public_booking_enabled = false where id = v_org;
  assert not exists (select 1 from public.get_salon_catalog() c where c.slug = v_slug), 'booking is off';
  update public.organizations set public_booking_enabled = true where id = v_org;
  assert exists (select 1 from public.get_salon_catalog() c where c.slug = v_slug), 'back in search';

  insert into public.organization_subscriptions (organization_id, plan_id, status)
    select v_org, p.id, 'suspended' from public.subscription_plans p limit 1
    on conflict (organization_id) do update set status = 'suspended';
  assert not exists (select 1 from public.get_salon_catalog() c where c.slug = v_slug), 'suspended salon is hidden';
  update public.organization_subscriptions set status = 'active' where organization_id = v_org;

  update public.organizations set catalog_visible = false where id = v_org;
  assert not exists (select 1 from public.get_salon_catalog() c where c.slug = v_slug), 'opted out';
end;
$$;
