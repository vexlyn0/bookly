-- =============================================================================
-- 031 — Telegram-чаты привязывает только бот
-- =============================================================================
-- Кабинет пишет в базу из браузера (роль authenticated), и RLS разрешает владельцу
-- менять любые колонки своих строк. Без этой миграции владелец мог вручную вписать
-- чужой chat id в staff.telegram_chat_id / organizations.owner_telegram_chat_id /
-- bookings.client_telegram_chat_id — и бот слал бы его сообщения постороннему человеку.
--
-- Теперь из браузера чат можно только отвязать (null). Привязку делает сервер
-- (service_role) после /start <токен> в боте. Попытка вписать значение не даёт
-- ошибку — просто остаётся прежнее, чтобы не ломать сохранение формы.
-- Безопасно запускать повторно.
-- =============================================================================

begin;

create or replace function public.protect_telegram_chat_ids()
returns trigger
language plpgsql
as $$
declare
  v_column text := tg_argv[0];
  v_new text := to_jsonb(new) ->> v_column;
  v_old text := case when tg_op = 'UPDATE' then to_jsonb(old) ->> v_column else null end;
begin
  -- Сервер (service_role) и функции security definer — без ограничений
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if v_new is not null and v_new is distinct from v_old then
    new := jsonb_populate_record(new, jsonb_build_object(v_column, v_old));
  end if;

  return new;
end;
$$;

drop trigger if exists staff_protect_telegram_chat on public.staff;
create trigger staff_protect_telegram_chat
  before insert or update on public.staff
  for each row execute function public.protect_telegram_chat_ids('telegram_chat_id');

drop trigger if exists organizations_protect_telegram_chat on public.organizations;
create trigger organizations_protect_telegram_chat
  before insert or update on public.organizations
  for each row execute function public.protect_telegram_chat_ids('owner_telegram_chat_id');

drop trigger if exists bookings_protect_telegram_chat on public.bookings;
create trigger bookings_protect_telegram_chat
  before insert or update on public.bookings
  for each row execute function public.protect_telegram_chat_ids('client_telegram_chat_id');

commit;
