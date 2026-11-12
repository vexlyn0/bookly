-- Сценарии миграции 031 (Telegram-чаты привязывает только бот)
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000031', 'tg-protect@test.kz');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000031', false);

-- В Supabase у authenticated есть права на таблицу по умолчанию; в тестовой базе выдаём явно
grant update on public.organizations to authenticated;

do $$
declare
  v_org uuid;
  v_staff uuid;
  v_staff3 uuid;
  v_chat text;
begin
  v_org := (public.create_organization('Салон 031', 'beauty_salon')->>'id')::uuid;
  insert into public.staff (organization_id, name) values (v_org, 'Мастер') returning id into v_staff;

  -- Сервер (бот) привязывает чаты
  update public.staff set telegram_chat_id = '111' where id = v_staff;
  update public.organizations set owner_telegram_chat_id = '222' where id = v_org;

  -- Из браузера: вписать чужой чат нельзя — остаётся прежний
  set local role authenticated;
  update public.staff set telegram_chat_id = '999', name = 'Мастер 2' where id = v_staff;
  update public.organizations set owner_telegram_chat_id = '999' where id = v_org;
  reset role;

  select telegram_chat_id into v_chat from public.staff where id = v_staff;
  assert v_chat = '111', 'staff chat kept: ' || coalesce(v_chat, 'null');
  assert (select name from public.staff where id = v_staff) = 'Мастер 2', 'other columns still saved';
  select owner_telegram_chat_id into v_chat from public.organizations where id = v_org;
  assert v_chat = '222', 'owner chat kept: ' || coalesce(v_chat, 'null');

  -- Новый мастер из браузера с вписанным чатом — чат не сохраняется
  set local role authenticated;
  insert into public.staff (organization_id, name, telegram_chat_id) values (v_org, 'Мастер 3', '999') returning id into v_staff3;
  reset role;
  assert (select telegram_chat_id from public.staff where id = v_staff3) is null, 'chat on insert dropped';

  -- Из браузера: отвязать можно
  set local role authenticated;
  update public.staff set telegram_chat_id = null where id = v_staff;
  update public.organizations set owner_telegram_chat_id = null where id = v_org;
  reset role;

  assert (select telegram_chat_id from public.staff where id = v_staff) is null, 'staff chat unlinked';
  assert (select owner_telegram_chat_id from public.organizations where id = v_org) is null, 'owner chat unlinked';
end;
$$;
