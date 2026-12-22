/**
 * Bookly — API бронирований (Supabase + RLS)
 */
window.BooklyBookings = (() => {
  const BOOKING_SELECT = "*, services(name, duration_minutes, is_active), staff(name, is_active)";
  /** Больше строк за один запрос Supabase не отдаёт. */
  const PAGE = 1000;
  /** Сколько прошедших записей показываем за раз. */
  const PAST_PAGE = 30;

  const log = (...args) => {
    if (window.BooklyAuth?.log) {
      BooklyAuth.log("[Bookings]", ...args);
    } else {
      console.log("[BooklyBookings]", ...args);
    }
  };

  /**
   * Записи по порядку: за всё время (по ним считаются «Клиенты» и «Аналитика»)
   * или начиная с даты from. Читаем порциями, пока база не отдаст всё.
   */
  async function list(organizationId, { from = "" } = {}) {
    log("list:", organizationId, from);
    const supabase = await BooklyAuth.getClient();
    const rows = [];

    for (;;) {
      let query = supabase.from("bookings").select(BOOKING_SELECT).eq("organization_id", organizationId);
      if (from) query = query.gte("booking_date", from);

      const { data, error } = await query
        .order("booking_date", { ascending: true })
        .order("start_time", { ascending: true })
        .order("id", { ascending: true })
        .range(rows.length, rows.length + PAGE - 1);

      if (error) {
        log("list error:", error.message);
        throw error;
      }

      rows.push(...(data || []));
      if (!data || data.length < PAGE) return rows;
    }
  }

  /** Время приёма закончилось. */
  function isOver(booking) {
    return BooklyBookingsSlots.isPastSlot(
      booking.booking_date,
      BooklyBookingsSlots.timeToMinutes(booking.end_time)
    );
  }

  /** Текст поиска без знаков, которые в базе значат «любые символы» или закрывают кавычку. */
  function cleanSearch(text) {
    return String(text || "")
      .replace(/[%_*\\"]/g, "")
      .trim()
      .toLowerCase();
  }

  /**
   * Прошедшие записи, новые сверху, по PAST_PAGE штук. Фильтры проверяет база:
   * за год записей набираются тысячи, и загружать их все ради поиска нельзя.
   * @returns {Promise<{ items: object[], hasMore: boolean }>}
   */
  async function listPast(
    organizationId,
    { search = "", status = "all", staffId = "all", date = "", offset = 0 } = {}
  ) {
    const supabase = await BooklyAuth.getClient();
    const now = new Date();
    const today = BooklyBookingsSlots.formatDateLocal(now);
    const time = BooklyBookingsSlots.minutesToTime(now.getHours() * 60 + now.getMinutes());

    let query = supabase
      .from("bookings")
      .select(BOOKING_SELECT)
      .eq("organization_id", organizationId)
      .or(`booking_date.lt.${today},and(booking_date.eq.${today},end_time.lte."${time}")`);

    if (status !== "all") query = query.eq("status", status);
    if (staffId !== "all") query = query.eq("staff_id", staffId);
    if (date) query = query.eq("booking_date", date);

    const text = cleanSearch(search);
    if (text) query = query.or(`client_name.ilike."%${text}%",client_phone.ilike."%${text}%"`);

    // Просим на одну запись больше, чем покажем: так видно, есть ли продолжение.
    const { data, error } = await query
      .order("booking_date", { ascending: false })
      .order("start_time", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + PAST_PAGE);

    if (error) {
      log("listPast error:", error.message);
      throw error;
    }

    const rows = data || [];
    return { items: rows.slice(0, PAST_PAGE), hasMore: rows.length > PAST_PAGE };
  }

  /** Одна запись в её нынешнем виде; null, если её уже удалили. */
  async function get(bookingId) {
    const supabase = await BooklyAuth.getClient();
    const { data, error } = await supabase
      .from("bookings")
      .select(BOOKING_SELECT)
      .eq("id", bookingId)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  /** Записи организации за период [fromDate, toDate] включительно (для календаря). */
  async function listRange(organizationId, fromDate, toDate) {
    const supabase = await BooklyAuth.getClient();

    const { data, error } = await supabase
      .from("bookings")
      .select("id, staff_id, service_id, booking_date, start_time, end_time, status, source, price, paid_amount, client_name, client_phone, client_comment, services(name)")
      .eq("organization_id", organizationId)
      .gte("booking_date", fromDate)
      .lte("booking_date", toDate)
      .order("start_time", { ascending: true });

    if (error) {
      log("listRange error:", error.message);
      throw error;
    }

    return data || [];
  }

  async function listForStaffDate(staffId, bookingDate) {
    const supabase = await BooklyAuth.getClient();

    const { data, error } = await supabase
      .from("bookings")
      .select("id, start_time, end_time, status")
      .eq("staff_id", staffId)
      .eq("booking_date", bookingDate);

    if (error) throw error;
    return data || [];
  }

  async function getStaffForService(organizationId, serviceId) {
    const supabase = await BooklyAuth.getClient();

    const { data, error } = await supabase
      .from("staff_services")
      .select("staff_id, staff(id, name, is_active)")
      .eq("organization_id", organizationId)
      .eq("service_id", serviceId);

    if (error) throw error;

    return (data || [])
      .map((row) => row.staff)
      .filter((member) => member && member.is_active)
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }

  async function create(organizationId, payload) {
    log("create:", payload.booking_date, payload.start_time);
    const supabase = await BooklyAuth.getClient();

    const startTime = BooklyBookingsSlots.formatTimeForInput(payload.start_time);

    const { data, error } = await supabase
      .from("bookings")
      .insert([
        {
          organization_id: organizationId,
          service_id: payload.service_id,
          staff_id: payload.staff_id,
          client_name: payload.client_name,
          client_phone: payload.client_phone,
          client_email: payload.client_email,
          client_comment: payload.client_comment,
          booking_date: payload.booking_date,
          start_time: startTime,
          end_time: startTime,
          status: payload.status || "confirmed",
          source: "manual",
        },
      ])
      .select(BOOKING_SELECT)
      .single();

    if (error) {
      log("create error:", error.message);
      throw error;
    }

    return data;
  }

  async function update(bookingId, payload, snapshot = null) {
    log("update:", bookingId);
    const supabase = await BooklyAuth.getClient();

    const startTime = BooklyBookingsSlots.formatTimeForInput(payload.start_time);
    const reschedule = isReschedule(snapshot, payload);

    const body = {
      client_name: payload.client_name,
      client_phone: payload.client_phone,
      client_email: payload.client_email,
      client_comment: payload.client_comment,
      status: payload.status,
    };

    if (reschedule) {
      Object.assign(body, {
        service_id: payload.service_id,
        staff_id: payload.staff_id,
        booking_date: payload.booking_date,
        start_time: startTime,
        end_time: startTime,
      });
    }

    const { data, error } = await supabase
      .from("bookings")
      .update(body)
      .eq("id", bookingId)
      .select(BOOKING_SELECT)
      .single();

    if (error) {
      log("update error:", error.message);
      throw error;
    }

    return data;
  }

  async function setStatus(bookingId, status) {
    const supabase = await BooklyAuth.getClient();

    const { data, error } = await supabase
      .from("bookings")
      .update({ status })
      .eq("id", bookingId)
      .select(BOOKING_SELECT)
      .single();

    if (error) throw error;
    return data;
  }

  /** Визит состоялся: «Завершена» и, если указана, фактическая сумма оплаты. */
  async function completeVisit(bookingId, paidAmount = null) {
    const supabase = await BooklyAuth.getClient();
    const body = { status: "completed" };
    if (paidAmount !== null && paidAmount !== undefined) body.paid_amount = paidAmount;

    const { data, error } = await supabase
      .from("bookings")
      .update(body)
      .eq("id", bookingId)
      .select(BOOKING_SELECT)
      .single();

    if (error) throw error;
    return data;
  }

  async function remove(bookingId) {
    const supabase = await BooklyAuth.getClient();
    const { error } = await supabase.from("bookings").delete().eq("id", bookingId);
    if (error) throw error;
  }

  function computeStats(bookings) {
    const today = BooklyBookingsSlots.formatDateLocal(new Date());
    const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

    let todayCount = 0;
    let upcomingCount = 0;

    for (const item of bookings || []) {
      if (item.status === "canceled" || item.status === "no_show") continue;

      if (item.booking_date === today) {
        todayCount += 1;
      }

      if (!BooklyBookingsConstants.UPCOMING_STATUSES.includes(item.status)) continue;

      if (item.booking_date > today) {
        upcomingCount += 1;
        continue;
      }

      if (item.booking_date === today) {
        const start = BooklyBookingsSlots.timeToMinutes(item.start_time);
        if (start !== null && start > nowMinutes) {
          upcomingCount += 1;
        }
      }
    }

    return { todayCount, upcomingCount };
  }

  /** Снимок записи для уведомления мастера (состояние «до изменения»). */
  function toNotifySnapshot(booking) {
    if (!booking) return null;
    return {
      staff_id: booking.staff_id,
      booking_date: booking.booking_date,
      start_time: booking.start_time,
      end_time: booking.end_time,
      status: booking.status,
      client_name: booking.client_name,
      client_phone: booking.client_phone,
      service_name: booking.services?.name || "",
    };
  }

  /**
   * Просит сервер уведомить мастера в Telegram. Не блокирует интерфейс и не бросает:
   * запись уже сохранена, уведомление — дополнительное действие.
   */
  async function notifyChange(event, bookingId, previous = null) {
    try {
      const supabase = await BooklyAuth.getClient();
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token || !bookingId) return;

      const response = await fetch(booklyApiUrl("/api/bookings/notify"), {
        method: "POST",
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ event, booking_id: bookingId, previous }),
      });
      if (!response.ok) log("notify failed:", response.status);
    } catch (error) {
      log("notify error:", error?.message);
    }
  }

  /**
   * Владелец подтвердил (paid = true) или отклонил предоплату Kaspi.
   * Через сервер: он же сообщит клиенту в Telegram.
   */
  async function settlePrepay(bookingId, paid) {
    const supabase = await BooklyAuth.getClient();
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) throw new Error("Войдите в аккаунт заново.");

    const response = await fetch(booklyApiUrl(`/api/bookings/${encodeURIComponent(bookingId)}/prepay`), {
      method: "POST",
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ paid: paid === true }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || "Не удалось сохранить.");
    return payload;
  }

  function isReschedule(snapshot, payload) {
    if (!snapshot) return true;

    const startTime = BooklyBookingsSlots.formatTimeForInput(payload.start_time);
    const snapshotStart = BooklyBookingsSlots.formatTimeForInput(snapshot.start_time);

    return (
      snapshot.service_id !== payload.service_id ||
      snapshot.staff_id !== payload.staff_id ||
      String(snapshot.booking_date) !== String(payload.booking_date) ||
      snapshotStart !== startTime
    );
  }

  return {
    list,
    listPast,
    get,
    isOver,
    cleanSearch,
    listForStaffDate,
    getStaffForService,
    create,
    update,
    isReschedule,
    setStatus,
    completeVisit,
    listRange,
    remove,
    computeStats,
    toNotifySnapshot,
    notifyChange,
    settlePrepay,
  };
})();
