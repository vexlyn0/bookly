/**
 * Bookly — раздел «Записи»
 *
 * «Предстоящие»: всё, чьё время ещё не кончилось. Как только приём закончился,
 * запись сама уходит из списка. Из базы она не удаляется: по ней считаются выручка
 * и клиенты, поэтому посмотреть её можно в «Прошедших».
 */
window.BooklyBookingsUI = (() => {
  let organization = null;
  /** Сегодняшние и будущие записи (закончившиеся сегодня тоже: их считает «Записей сегодня»). */
  let bookings = [];
  /** Прошедшие: грузятся порциями, когда открыта вкладка «Прошедшие». */
  let past = [];
  let pastHasMore = false;
  let pastRequest = 0;
  /** "current" — предстоящие, "past" — прошедшие */
  let view = "current";
  let searchTimer = null;
  let services = [];
  let staffMembers = [];
  let editingId = null;
  let editingBooking = null;
  let editingSnapshot = null;
  let cancelTargetId = null;
  let deleteTargetId = null;
  let staffSchedulesCache = new Map();
  /** Предзаполнение из календаря: { staffId, date, startTime } */
  let pendingPrefill = null;

  const els = {};

  function cacheElements() {
    els.section = document.getElementById("bookings-section");
    els.list = document.getElementById("bookings-list");
    els.empty = document.getElementById("bookings-empty");
    els.search = document.getElementById("bookings-search");
    els.filterStatus = document.getElementById("bookings-filter-status");
    els.filterStaff = document.getElementById("bookings-filter-staff");
    els.filterDate = document.getElementById("bookings-filter-date");
    els.addBtn = document.getElementById("bookings-add-btn");
    els.views = document.getElementById("bookings-views");
    els.more = document.getElementById("bookings-more");
    els.todayCount = document.getElementById("dashboard-today-bookings");
    els.upcomingCount = document.getElementById("dashboard-upcoming-bookings");
    els.formModal = document.getElementById("booking-modal");
    els.form = document.getElementById("booking-form");
    els.formTitle = document.getElementById("booking-modal-title");
    els.formError = document.getElementById("booking-form-error");
    els.formSubmit = document.getElementById("booking-form-submit");
    els.slotsHint = document.getElementById("booking-slots-hint");
    els.slotsSelect = document.getElementById("booking-start-time");
    els.cancelModal = document.getElementById("cancel-booking-modal");
    els.cancelName = document.getElementById("cancel-booking-label");
    els.cancelConfirm = document.getElementById("cancel-booking-confirm");
    els.deleteModal = document.getElementById("delete-booking-modal");
    els.deleteName = document.getElementById("delete-booking-label");
    els.deleteConfirm = document.getElementById("delete-booking-confirm");
  }

  function init(org) {
    organization = org;
    cacheElements();
    if (!els.section) return;

    els.addBtn?.addEventListener("click", () => openForm());
    els.search?.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, view === "past" ? 300 : 0);
    });
    els.filterStatus?.addEventListener("change", applyFilters);
    els.filterStaff?.addEventListener("change", applyFilters);
    els.filterDate?.addEventListener("change", handleDateFilter);
    els.more?.addEventListener("click", () => loadPast({ more: true }));

    // Вкладки над списком и кнопка «Искать в прошедших» под пустым результатом
    [els.views, els.empty].forEach((box) => {
      box?.addEventListener("click", (event) => {
        const button = event.target.closest("[data-view]");
        if (button) setView(button.dataset.view);
      });
    });

    // Ссылки на прошедшие записи из других разделов («Сегодня», «Аналитика»)
    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-open-past-bookings]")) openPast();
    });

    // Открыли раздел: список свежий и начинается с предстоящих.
    document
      .querySelector('.sidebar__link[data-section="bookings"]')
      ?.addEventListener("click", () => {
        selectView(viewForDate());
        if (view === "current") renderList(); // прежний список, пока грузится свежий
        loadBookings();
      });

    setInterval(dropFinished, 60000);
    els.form?.addEventListener("submit", handleFormSubmit);
    els.cancelConfirm?.addEventListener("click", handleCancelConfirm);
    els.deleteConfirm?.addEventListener("click", handleDeleteConfirm);

    els.formModal?.addEventListener("click", (e) => {
      if (e.target === els.formModal) closeModals();
    });
    els.cancelModal?.addEventListener("click", (e) => {
      if (e.target === els.cancelModal) closeModals();
    });
    els.deleteModal?.addEventListener("click", (e) => {
      if (e.target === els.deleteModal) closeModals();
    });

    document.querySelectorAll("[data-close-booking-modal]").forEach((btn) => {
      btn.addEventListener("click", closeModals);
    });

    document.addEventListener("bookly:blacklist-changed", renderList);

    const clientNotifyModal = document.getElementById("client-notify-modal");
    clientNotifyModal?.addEventListener("click", (e) => {
      if (e.target === clientNotifyModal) closeClientNotify();
    });
    document.querySelectorAll("[data-close-client-notify]").forEach((btn) => {
      btn.addEventListener("click", closeClientNotify);
    });

    const serviceSelect = els.form?.elements.namedItem("service_id");
    const staffSelect = els.form?.elements.namedItem("staff_id");
    const dateInput = els.form?.elements.namedItem("booking_date");

    serviceSelect?.addEventListener("change", handleServiceChange);
    staffSelect?.addEventListener("change", handleStaffChange);
    dateInput?.addEventListener("change", handleDateChange);

    loadBookings();
  }

  async function loadReferenceData() {
    const [serviceList, staffList] = await Promise.all([
      BooklyServices.list(organization.id),
      BooklyStaff.list(organization.id),
    ]);
    services = serviceList;
    staffMembers = staffList;
    populateStaffFilter();
  }

  function populateStaffFilter() {
    if (!els.filterStaff) return;
    const current = els.filterStaff.value;
    els.filterStaff.innerHTML =
      '<option value="all">Все сотрудники</option>' +
      staffMembers
        .map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`)
        .join("");
    els.filterStaff.value = current || "all";
  }

  async function loadBookings() {
    try {
      const startedIn = view;
      await loadReferenceData();
      bookings = await BooklyBookings.list(organization.id, { from: todayDate() });
      updateDashboard();
      if (view === "current") renderList();
      else if (startedIn === "past") await loadPast();
    } catch (error) {
      BooklyBookingsErrors.logError("load", error);
      showEmpty(BooklyBookingsErrors.fromError(error));
    }
  }

  /**
   * Прошедшие записи: порциями и только по запросу. Фильтры проверяет база,
   * поэтому поиск видит всю историю, а не только то, что уже загружено.
   */
  async function loadPast({ more = false } = {}) {
    const request = ++pastRequest;
    if (els.more) els.more.disabled = true;

    try {
      const page = await BooklyBookings.listPast(organization.id, {
        ...readFilters(),
        offset: more ? past.length : 0,
      });
      if (request !== pastRequest) return; // пока ждали, сменили фильтр или вкладку

      const shown = more ? past : [];
      const known = new Set(shown.map((item) => item.id));
      past = [...shown, ...page.items.filter((item) => !known.has(item.id))];
      pastHasMore = page.hasMore;
      renderList();
    } catch (error) {
      if (request !== pastRequest) return;
      BooklyBookingsErrors.logError("past", error);
      if (more) alert(BooklyBookingsErrors.fromError(error));
      else showEmpty(BooklyBookingsErrors.fromError(error));
    } finally {
      if (els.more) els.more.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Предстоящие и прошедшие
  // ---------------------------------------------------------------------------

  function todayDate() {
    return BooklyBookingsSlots.formatDateLocal(new Date());
  }

  function selectView(next) {
    view = next;
    pastRequest += 1; // ответ для прежней вкладки уже не нужен
    els.views?.querySelectorAll("[data-view]").forEach((tab) => {
      const active = tab.dataset.view === view;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
  }

  function setView(next) {
    selectView(next);
    if (view === "past") {
      showEmpty("Загрузка…");
      loadPast();
    } else {
      renderList();
    }
  }

  /** В фильтре прошедший день: искать нужно в прошедших. */
  function viewForDate() {
    const date = String(els.filterDate?.value || "");
    return date && date < todayDate() ? "past" : "current";
  }

  function openPast() {
    if (els.search) els.search.value = "";
    if (els.filterDate) els.filterDate.value = "";
    if (els.filterStatus) els.filterStatus.value = "all";
    if (els.filterStaff) els.filterStaff.value = "all";
    BooklyAppShell.open("bookings");
    setView("past");
  }

  function applyFilters() {
    if (view === "past") loadPast();
    else renderList();
  }

  function handleDateFilter() {
    const date = String(els.filterDate?.value || "");
    if (!date || date === todayDate()) applyFilters();
    else setView(viewForDate());
  }

  /** Раз в минуту: закончившиеся записи уходят из предстоящих, обновлять страницу не нужно. */
  function dropFinished() {
    updateDashboard();
    if (view !== "current" || !els.list) return;

    const finished = [...els.list.querySelectorAll(".booking-card")].filter((card) => {
      const booking = findBooking(card.dataset.id);
      // Владелец прямо сейчас выбирает статус в этой карточке: не убираем её из-под руки.
      return booking && BooklyBookings.isOver(booking) && !card.querySelector("select:focus");
    });

    finished.forEach((card) => card.remove());
    if (finished.length && !els.list.children.length) renderList();
  }

  function findBooking(id) {
    return bookings.find((item) => item.id === id) || past.find((item) => item.id === id) || null;
  }

  /** Сохранённая запись: после переноса она может перейти из прошедших в предстоящие. */
  function storeBooking(saved) {
    const filters = readFilters();
    bookings = bookings.filter((item) => item.id !== saved.id);
    if (saved.booking_date >= todayDate()) {
      bookings = [...bookings, saved].sort(
        (a, b) =>
          a.booking_date.localeCompare(b.booking_date) ||
          String(a.start_time).localeCompare(String(b.start_time))
      );
    }
    past = past
      .map((item) => (item.id === saved.id ? saved : item))
      .filter((item) => BooklyBookings.isOver(item) && matchesFilters(item, filters));
  }

  /** Сообщает другим разделам (календарь), что записи изменились. */
  function emitChange() {
    document.dispatchEvent(new CustomEvent("bookly:bookings-changed"));
  }

  function updateDashboard() {
    const stats = BooklyBookings.computeStats(bookings);
    if (els.todayCount) els.todayCount.textContent = String(stats.todayCount);
    if (els.upcomingCount) els.upcomingCount.textContent = String(stats.upcomingCount);
  }

  function readFilters() {
    return {
      search: BooklyBookings.cleanSearch(els.search?.value),
      status: String(els.filterStatus?.value || "all"),
      staffId: String(els.filterStaff?.value || "all"),
      date: String(els.filterDate?.value || ""),
    };
  }

  function matchesFilters(item, { search, status, staffId, date }) {
    const matchesSearch =
      !search ||
      item.client_name.toLowerCase().includes(search) ||
      String(item.client_phone || "").toLowerCase().includes(search);

    const matchesStatus = status === "all" || item.status === status;
    const matchesStaff = staffId === "all" || item.staff_id === staffId;
    const matchesDate = !date || item.booking_date === date;

    return matchesSearch && matchesStatus && matchesStaff && matchesDate;
  }

  function getVisibleBookings() {
    if (view === "past") return past;
    const filters = readFilters();
    return bookings.filter((item) => !BooklyBookings.isOver(item) && matchesFilters(item, filters));
  }

  function formatDateRu(dateStr) {
    if (!dateStr) return "—";
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  function formatTimeRange(start, end) {
    const s = BooklyBookingsSlots.formatTimeForInput(start);
    const e = BooklyBookingsSlots.formatTimeForInput(end);
    return `${s} – ${e}`;
  }

  function showEmpty(text, button = "") {
    if (!els.list || !els.empty) return;
    els.list.innerHTML = "";
    els.empty.hidden = false;
    els.empty.innerHTML = `<p>${escapeHtml(text)}</p>${button}`;
    if (els.more) els.more.hidden = true;
  }

  function showNothingFound() {
    const { search, status, staffId, date } = readFilters();
    const filtered = search || status !== "all" || staffId !== "all" || date;

    if (view === "past") {
      showEmpty(
        filtered
          ? "Среди прошедших ничего не нашлось. Измените фильтры."
          : "Прошедших записей пока нет. Запись появится здесь сама, когда закончится её время."
      );
    } else if (filtered) {
      const button = '<button class="btn btn--outline btn--sm" type="button" data-view="past">Искать в прошедших</button>';
      showEmpty("Среди предстоящих ничего не нашлось.", date > todayDate() ? "" : button);
    } else {
      showEmpty("Предстоящих записей нет. Закончившиеся сами уходят в «Прошедшие».");
    }
  }

  function renderList() {
    if (!els.list || !els.empty) return;
    const items = getVisibleBookings();

    if (!items.length && view === "past" && pastHasMore) {
      loadPast(); // отметили все загруженные, а в базе под этот фильтр есть ещё
      return;
    }

    if (!items.length) {
      showNothingFound();
      return;
    }

    els.empty.hidden = true;
    if (els.more) els.more.hidden = !(view === "past" && pastHasMore);
    els.list.innerHTML = items
      .map((item) => {
        const over = BooklyBookings.isOver(item);
        // Время прошло, а «Пришёл» или «Не пришёл» никто не нажал: в выручке визита пока нет.
        const unmarked = over && ACTIVE_STATUSES.includes(item.status);
        const status = unmarked
          ? { label: "Не отмечена", badge: "booking-badge--pending" }
          : BooklyBookingsConstants.getStatus(item.status);
        const serviceName = item.services?.name || "—";
        const staffName = item.staff?.name || "—";
        const blocked = window.BooklyBlacklist?.isBlocked(item.client_phone);

        return `
          <article class="booking-card" data-id="${item.id}">
            <div class="booking-card__main">
              <div class="booking-card__header">
                <div>
                  <p class="booking-card__datetime">${formatDateRu(item.booking_date)} · ${formatTimeRange(item.start_time, item.end_time)}</p>
                  <h3 class="booking-card__client">${escapeHtml(item.client_name)}</h3>
                </div>
                <span class="booking-card__badge ${status.badge}">${status.label}</span>
              </div>
              <div class="booking-card__meta">
                <span>${escapeHtml(item.client_phone)}${blocked ? ` <span class="booking-blocked">чёрный список</span>` : ""}</span>
                <span class="booking-card__dot" aria-hidden="true">·</span>
                <span>${escapeHtml(serviceName)}</span>
                <span class="booking-card__dot" aria-hidden="true">·</span>
                <span>${escapeHtml(staffName)}</span>
                <span class="booking-card__dot" aria-hidden="true">·</span>
                <span>${BooklyBookingsConstants.getSourceLabel(item.source)}</span>
              </div>
              ${renderPrepay(item)}
            </div>
            <div class="booking-card__actions">
              <select class="field__select booking-card__status" data-action="status" data-id="${item.id}" aria-label="Статус">
                ${BooklyBookingsConstants.STATUSES.map(
                  (s) =>
                    `<option value="${s.value}" ${s.value === item.status ? "selected" : ""}>${s.label}</option>`
                ).join("")}
              </select>
              <button class="btn btn--ghost btn--sm" type="button" data-action="edit" data-id="${item.id}">Изменить</button>
              ${
                item.status !== "canceled" && !over
                  ? `<button class="btn btn--ghost btn--sm" type="button" data-action="cancel" data-id="${item.id}">Отменить</button>`
                  : ""
              }
              <button class="btn btn--ghost btn--sm booking-card__delete" type="button" data-action="delete" data-id="${item.id}">Удалить</button>
              ${
                blocked || !window.BooklyBlacklist
                  ? ""
                  : `<button class="btn btn--ghost btn--sm booking-card__block" type="button" data-action="block" data-id="${item.id}" title="Запретить онлайн-запись с этого номера">В чёрный список</button>`
              }
            </div>
          </article>
        `;
      })
      .join("");

    els.list.querySelectorAll("[data-action='edit'], [data-action='cancel'], [data-action='delete'], [data-action='block'], [data-action='prepay-ok'], [data-action='prepay-no']").forEach((btn) => {
      btn.addEventListener("click", handleCardAction);
    });

    els.list.querySelectorAll("[data-action='status']").forEach((select) => {
      select.addEventListener("change", handleStatusChange);
    });
  }

  async function handleCardAction(event) {
    const action = event.currentTarget.dataset.action;
    const booking = findBooking(event.currentTarget.dataset.id);
    if (!booking) return;

    if (action === "edit") {
      await openForm(booking);
      return;
    }

    if (action === "cancel") {
      openCancelModal(booking);
      return;
    }

    if (action === "delete") {
      openDeleteModal(booking);
      return;
    }

    if (action === "block") {
      await blockClient(booking);
      return;
    }

    if (action === "prepay-ok" || action === "prepay-no") {
      await settlePrepay(booking, action === "prepay-ok", event.currentTarget);
    }
  }

  // ---------------------------------------------------------------------------
  // Предоплата Kaspi
  // ---------------------------------------------------------------------------

  function formatMoney(value) {
    return `${Math.round(Number(value) || 0).toLocaleString("ru-RU")} ₸`;
  }

  /** Строка о предоплате в карточке записи + кнопки, пока оплата не подтверждена. */
  function renderPrepay(item) {
    if (!item.prepay_status) return "";
    const amount = formatMoney(item.prepay_amount);
    const waiting = item.status === "pending" && ["awaiting", "claimed"].includes(item.prepay_status);
    const deadline = item.prepay_deadline
      ? new Date(item.prepay_deadline).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      : "";
    const text = {
      awaiting: `💳 Ждёт предоплату ${amount}${deadline ? ` — до ${deadline}, потом отменится сама` : ""}`,
      claimed: `💳 Клиент отметил оплату ${amount} — проверьте Kaspi`,
      paid: `💳 Предоплата ${amount} получена`,
      rejected: `💳 Оплата ${amount} не найдена — запись отменена`,
      expired: `💳 Не оплачено вовремя — запись отменена`,
    }[item.prepay_status];

    return `
      <div class="booking-prepay booking-prepay--${item.prepay_status}">
        <span>${escapeHtml(text || "")}</span>
        ${
          waiting
            ? `<span class="booking-prepay__actions">
                <button class="btn btn--primary btn--sm" type="button" data-action="prepay-ok" data-id="${item.id}">Деньги пришли</button>
                <button class="btn btn--ghost btn--sm" type="button" data-action="prepay-no" data-id="${item.id}">Не пришли</button>
              </span>`
            : ""
        }
      </div>`;
  }

  async function settlePrepay(booking, paid, button) {
    const question = paid
      ? `Подтвердить, что ${formatMoney(booking.prepay_amount)} от ${booking.client_name} пришли на Kaspi? Запись станет подтверждённой.`
      : `Оплата от ${booking.client_name} не пришла? Запись будет отменена, клиент получит сообщение.`;
    if (!confirm(question)) return;

    if (button) button.disabled = true;
    try {
      const result = await BooklyBookings.settlePrepay(booking.id, paid);
      if (!result.changed) alert("Эту оплату уже обработали — например, в Telegram.");
      await loadBookings();
      emitChange();
    } catch (error) {
      alert(error.message || "Не удалось сохранить.");
      if (button) button.disabled = false;
    }
  }

  async function blockClient(booking) {
    const ok = confirm(
      `Добавить ${booking.client_phone} (${booking.client_name}) в чёрный список?\n\n` +
        "С этого номера нельзя будет записаться онлайн. Уже созданные записи останутся — отмените их, если нужно."
    );
    if (!ok) return;

    try {
      await BooklyBlacklist.add({ phone: booking.client_phone, clientName: booking.client_name });
    } catch (error) {
      alert(error.message || "Не удалось добавить номер в чёрный список.");
    }
  }

  async function handleStatusChange(event) {
    const select = event.currentTarget;
    const id = select.dataset.id;
    const status = select.value;
    const before = findBooking(id);
    const previous = before?.status;

    try {
      select.disabled = true;
      const updated = await BooklyBookings.setStatus(id, status);
      storeBooking(updated);
      updateDashboard();
      renderList();
      emitChange();
      afterBookingChange(before, updated);
    } catch (error) {
      select.value = previous;
      BooklyBookingsErrors.logError("status", error);
      alert(BooklyBookingsErrors.fromError(error));
    } finally {
      select.disabled = false;
    }
  }

  function buildEditingSnapshot(booking) {
    if (!booking) return null;
    return {
      service_id: booking.service_id,
      staff_id: booking.staff_id,
      booking_date: booking.booking_date,
      start_time: BooklyBookingsSlots.formatTimeForInput(booking.start_time),
    };
  }

  function getSelectedService() {
    const serviceId = els.form?.elements.namedItem("service_id")?.value;
    return services.find((item) => item.id === serviceId) || null;
  }

  function getSelectedStaff() {
    const staffId = els.form?.elements.namedItem("staff_id")?.value;
    const fromList = staffMembers.find((item) => item.id === staffId);
    if (fromList) return fromList;
    if (editingSnapshot?.staff_id === staffId) {
      return { id: staffId, is_active: false };
    }
    return null;
  }

  function isRescheduleBlocked() {
    if (!editingId) return false;
    const service = getSelectedService();
    const staff = getSelectedStaff();
    if (!service || !staff) return false;
    return service.is_active !== true || staff.is_active !== true;
  }

  function syncScheduleFieldsState() {
    const dateInput = els.form?.elements.namedItem("booking_date");
    if (!dateInput || !els.slotsSelect) return;

    const blocked = isRescheduleBlocked();
    dateInput.disabled = blocked;

    if (blocked) {
      els.slotsSelect.disabled = true;
      if (els.slotsHint) {
        els.slotsHint.textContent = "Для переноса выберите активную услугу и активного сотрудника.";
      }
      return;
    }

    dateInput.disabled = false;
  }

  async function handleStaffChange() {
    syncScheduleFieldsState();
    if (!isRescheduleBlocked()) {
      await refreshSlots();
    }
  }

  async function handleDateChange() {
    if (isRescheduleBlocked()) {
      syncScheduleFieldsState();
      return;
    }
    await refreshSlots();
  }

  function populateServiceSelect(selectedId = "", { isEdit = false } = {}) {
    const select = els.form?.elements.namedItem("service_id");
    if (!select) return;

    const activeServices = services.filter((s) => s.is_active);
    const options = [];

    if (isEdit && selectedId) {
      const selected = services.find((s) => s.id === selectedId);
      if (selected && !selected.is_active) {
        options.push(selected);
      }
    }

    for (const service of activeServices) {
      if (!options.some((item) => item.id === service.id)) {
        options.push(service);
      }
    }

    select.innerHTML =
      '<option value="">Выберите услугу</option>' +
      options
        .map((service) => {
          const inactive = service.is_active !== true;
          const label = `${escapeHtml(service.name)} (${service.duration_minutes} мин)${inactive ? " — неактивна" : ""}`;
          const disabled = inactive && service.id !== selectedId ? "disabled" : "";
          return `<option value="${service.id}" ${service.id === selectedId ? "selected" : ""} ${disabled}>${label}</option>`;
        })
        .join("");

    syncScheduleFieldsState();
  }

  async function populateStaffSelect(serviceId, selectedId = "", { isEdit = false } = {}) {
    const select = els.form?.elements.namedItem("staff_id");
    if (!select) return;

    if (!serviceId) {
      select.innerHTML = '<option value="">Сначала выберите услугу</option>';
      select.disabled = true;
      return;
    }

    select.disabled = false;
    select.innerHTML = '<option value="">Загрузка…</option>';

    const staff = await BooklyBookings.getStaffForService(organization.id, serviceId);
    let options = [...staff];

    if (isEdit && selectedId && !options.some((member) => member.id === selectedId)) {
      const current = staffMembers.find((member) => member.id === selectedId);
      if (current) {
        options = [current, ...options];
      }
    }

    if (!options.length) {
      select.innerHTML = '<option value="">Нет сотрудников для этой услуги</option>';
      select.disabled = true;
      return;
    }

    select.innerHTML =
      '<option value="">Выберите сотрудника</option>' +
      options
        .map((member) => {
          const inactive = member.is_active !== true;
          const label = `${escapeHtml(member.name)}${inactive ? " — неактивен" : ""}`;
          const disabled = inactive && member.id !== selectedId ? "disabled" : "";
          return `<option value="${member.id}" ${member.id === selectedId ? "selected" : ""} ${disabled}>${label}</option>`;
        })
        .join("");

    syncScheduleFieldsState();
  }

  async function getSchedules(staffId) {
    if (staffSchedulesCache.has(staffId)) {
      return staffSchedulesCache.get(staffId);
    }
    const rows = await BooklySchedules.listForStaff(staffId);
    staffSchedulesCache.set(staffId, rows);
    return rows;
  }

  /** Время редактируемой записи, пока не сменили услугу, мастера или дату. */
  function getOwnTime() {
    const value = (name) => els.form.elements.namedItem(name).value;
    const same =
      editingSnapshot &&
      value("service_id") === editingSnapshot.service_id &&
      value("staff_id") === editingSnapshot.staff_id &&
      value("booking_date") === editingSnapshot.booking_date;
    return same ? editingSnapshot.start_time : "";
  }

  /**
   * Список времени в форме. Своё время записи есть в нём всегда: оно могло уже пройти,
   * но имя, телефон или комментарий у прошедшей записи исправить нужно.
   */
  function fillTimes(slots, selected = "") {
    const own = getOwnTime();
    const times = slots.map((slot) => ({ value: slot.start_time, label: slot.label }));
    if (own && !times.some((item) => item.value === own)) {
      times.unshift({ value: own, label: `${own} (текущее)` });
    }

    els.slotsSelect.innerHTML =
      '<option value="">Выберите время</option>' +
      times.map((item) => `<option value="${item.value}">${item.label}</option>`).join("");
    els.slotsSelect.disabled = !times.length;
    els.slotsSelect.value = times.some((item) => item.value === selected) ? selected : own;
  }

  async function refreshSlots() {
    const form = els.form;
    if (!form || !els.slotsSelect) return;

    if (isRescheduleBlocked()) {
      fillTimes([]);
      syncScheduleFieldsState();
      return;
    }
    syncScheduleFieldsState();

    const serviceId = form.elements.namedItem("service_id").value;
    const staffId = form.elements.namedItem("staff_id").value;
    const date = form.elements.namedItem("booking_date").value;
    const previous = els.slotsSelect.value;

    els.slotsSelect.innerHTML = '<option value="">Выберите время</option>';
    els.slotsSelect.disabled = true;
    if (els.slotsHint) els.slotsHint.textContent = "";

    if (!serviceId || !staffId || !date) {
      if (els.slotsHint) els.slotsHint.textContent = "Выберите услугу, сотрудника и дату.";
      return;
    }

    const service = services.find((s) => s.id === serviceId);
    if (!service) return;

    try {
      const [schedules, dayBookings, timeOff] = await Promise.all([
        getSchedules(staffId),
        BooklyBookings.listForStaffDate(staffId, date),
        BooklySchedules.listTimeOff(organization.id, { staffId, from: date, to: date }).catch(() => []),
      ]);

      const schedule = BooklyBookingsSlots.findScheduleForDate(schedules, date);
      const day = BooklyBookingsSlots.resolveDay(schedule, date, timeOff);
      const slots = BooklyBookingsSlots.computeSlots({
        schedule,
        durationMinutes: service.duration_minutes,
        bookings: dayBookings,
        excludeBookingId: editingId,
        dateStr: date,
        timeOff,
      });

      fillTimes(slots, previous);

      if (!day.schedule) {
        if (els.slotsHint) {
          els.slotsHint.textContent = day.off
            ? `Сотрудник не работает в этот день: ${day.off}.`
            : "Сотрудник не работает в этот день.";
        }
        return;
      }

      if (!slots.length) {
        if (els.slotsHint) {
          els.slotsHint.textContent = getOwnTime()
            ? "Другого свободного времени на эту дату нет."
            : "Нет свободных слотов на эту дату.";
        }
        return;
      }

      if (els.slotsHint) {
        els.slotsHint.textContent = `Длительность: ${service.duration_minutes} мин · шаг ${BooklyBookingsConstants.SLOT_STEP_MINUTES} мин`;
      }
    } catch (error) {
      BooklyBookingsErrors.logError("slots", error);
      if (els.slotsHint) els.slotsHint.textContent = BooklyBookingsErrors.fromError(error);
    }
  }

  async function handleServiceChange() {
    const serviceId = els.form?.elements.namedItem("service_id").value;
    await populateStaffSelect(serviceId, "", { isEdit: false });
    const staffSelect = els.form?.elements.namedItem("staff_id");
    if (staffSelect) {
      const prefillStaff = pendingPrefill?.staffId;
      const hasPrefillStaff =
        prefillStaff && [...staffSelect.options].some((option) => option.value === prefillStaff);
      staffSelect.value = hasPrefillStaff ? prefillStaff : "";
    }
    syncScheduleFieldsState();
    if (!isRescheduleBlocked()) {
      await refreshSlots();
      applyPrefillTime();
    }
  }

  function applyPrefillTime() {
    const time = pendingPrefill?.startTime;
    if (!time || !els.slotsSelect) return;
    if ([...els.slotsSelect.options].some((option) => option.value === time)) {
      els.slotsSelect.value = time;
    } else if (els.slotsHint && els.slotsSelect.options.length > 1) {
      els.slotsHint.textContent = `Время ${time} недоступно для этой услуги — выберите другое.`;
    }
  }

  /**
   * Новая запись из календаря: мастер, дата и время уже выбраны.
   * Если мастер оказывает одну услугу — она тоже подставляется.
   */
  async function openCreate({ staffId = "", date = "", startTime = "", clientName = "", clientPhone = "" } = {}) {
    await openForm(null);
    pendingPrefill = { staffId, date, startTime };

    if (date && els.form) els.form.elements.namedItem("booking_date").value = date;
    if (clientName && els.form) els.form.elements.namedItem("client_name").value = clientName;
    if (clientPhone && els.form) els.form.elements.namedItem("client_phone").value = clientPhone;
    if (!staffId) return;

    try {
      const serviceIds = await BooklyStaff.getServiceIds(staffId);
      const serviceSelect = els.form?.elements.namedItem("service_id");
      const available = serviceIds.filter((id) =>
        [...(serviceSelect?.options || [])].some((option) => option.value === id)
      );
      if (serviceSelect && available.length === 1) {
        serviceSelect.value = available[0];
        await handleServiceChange();
      } else if (els.slotsHint) {
        els.slotsHint.textContent = "Выберите услугу — мастер и время подставятся.";
      }
    } catch (error) {
      BooklyBookingsErrors.logError("prefill", error);
    }
  }

  /** Из «Сегодня» и календаря. Берём запись из базы: её могли изменить, пока кабинет открыт. */
  async function openEdit(bookingId) {
    try {
      const booking = await BooklyBookings.get(bookingId);
      if (booking) await openForm(booking);
    } catch (error) {
      BooklyBookingsErrors.logError("open", error);
      alert(BooklyBookingsErrors.fromError(error));
    }
  }

  async function openForm(booking = null) {
    pendingPrefill = null;
    editingId = booking?.id || null;
    editingBooking = booking;
    editingSnapshot = buildEditingSnapshot(booking);
    hideFormError();
    els.form?.reset();
    staffSchedulesCache.clear();

    if (els.formTitle) {
      els.formTitle.textContent = booking ? "Редактировать запись" : "Добавить запись";
    }
    if (els.formSubmit) {
      els.formSubmit.textContent = booking ? "Сохранить" : "Добавить";
    }

    await loadReferenceData();
    const isEdit = Boolean(booking);
    populateServiceSelect(booking?.service_id || "", { isEdit });

    const statusSelect = els.form?.elements.namedItem("status");
    if (statusSelect) {
      statusSelect.innerHTML = BooklyBookingsConstants.STATUSES.map(
        (s) => `<option value="${s.value}">${s.label}</option>`
      ).join("");
    }

    if (booking) {
      await populateStaffSelect(booking.service_id, booking.staff_id, { isEdit: true });
      els.form.elements.namedItem("booking_date").value = booking.booking_date;
      els.form.elements.namedItem("client_name").value = booking.client_name || "";
      els.form.elements.namedItem("client_phone").value = booking.client_phone || "";
      els.form.elements.namedItem("client_email").value = booking.client_email || "";
      els.form.elements.namedItem("client_comment").value = booking.client_comment || "";
      els.form.elements.namedItem("status").value = booking.status || "confirmed";
      await refreshSlots();
      els.slotsSelect.value = BooklyBookingsSlots.formatTimeForInput(booking.start_time);
      syncScheduleFieldsState();
    } else {
      await populateStaffSelect("", "", { isEdit: false });
      const today = BooklyBookingsSlots.formatDateLocal(new Date());
      els.form.elements.namedItem("booking_date").value = today;
      els.form.elements.namedItem("status").value = "confirmed";
    }

    els.formModal?.classList.add("is-open");
    els.formModal?.setAttribute("aria-hidden", "false");
  }

  function openCancelModal(booking) {
    cancelTargetId = booking.id;
    if (els.cancelName) {
      els.cancelName.textContent = `${booking.client_name} · ${formatDateRu(booking.booking_date)} ${formatTimeRange(booking.start_time, booking.end_time)}`;
    }
    els.cancelModal?.classList.add("is-open");
    els.cancelModal?.setAttribute("aria-hidden", "false");
  }

  function openDeleteModal(booking) {
    deleteTargetId = booking.id;
    if (els.deleteName) {
      els.deleteName.textContent = `${booking.client_name} · ${formatDateRu(booking.booking_date)}`;
    }
    els.deleteModal?.classList.add("is-open");
    els.deleteModal?.setAttribute("aria-hidden", "false");
  }

  function closeModals() {
    els.formModal?.classList.remove("is-open");
    els.formModal?.setAttribute("aria-hidden", "true");
    els.cancelModal?.classList.remove("is-open");
    els.cancelModal?.setAttribute("aria-hidden", "true");
    els.deleteModal?.classList.remove("is-open");
    els.deleteModal?.setAttribute("aria-hidden", "true");
    editingId = null;
    editingBooking = null;
    editingSnapshot = null;
    cancelTargetId = null;
    deleteTargetId = null;
    pendingPrefill = null;
    hideFormError();
  }

  async function handleFormSubmit(event) {
    event.preventDefault();
    hideFormError();
    BooklyAuthUI.clearFieldErrors(els.form);

    const form = els.form;
    const payload = {
      service_id: form.elements.namedItem("service_id").value,
      staff_id: form.elements.namedItem("staff_id").value,
      booking_date: form.elements.namedItem("booking_date").value,
      start_time: els.slotsSelect?.value,
      client_name: form.elements.namedItem("client_name").value,
      client_phone: form.elements.namedItem("client_phone").value,
      client_email: form.elements.namedItem("client_email").value,
      client_comment: form.elements.namedItem("client_comment").value,
      status: form.elements.namedItem("status").value,
      source: editingBooking ? editingBooking.source : "manual",
    };

    const result = BooklyBookingsValidation.validate(payload, { isEdit: Boolean(editingId) });

    if (!result.valid) {
      Object.entries(result.errors).forEach(([field, message]) => {
        const input =
          field === "start_time" ? els.slotsSelect : form.elements.namedItem(field);
        if (input) BooklyAuthUI.setFieldError(input, message);
      });
      return;
    }

    const reschedule = editingId
      ? BooklyBookings.isReschedule(editingSnapshot, result.data)
      : false;

    if (reschedule && isRescheduleBlocked()) {
      const service = getSelectedService();
      const staff = getSelectedStaff();
      if (service?.is_active !== true) {
        showFormError(BooklyBookingsErrors.CODE_MESSAGES.BOOKING_RESCHEDULE_SERVICE_INACTIVE);
      } else if (staff?.is_active !== true) {
        showFormError(BooklyBookingsErrors.CODE_MESSAGES.BOOKING_RESCHEDULE_STAFF_INACTIVE);
      } else {
        showFormError("Для переноса выберите активную услугу и активного сотрудника.");
      }
      return;
    }

    BooklyAuthUI.setButtonLoading(els.formSubmit, true, "Сохранение…", editingId ? "Сохранить" : "Добавить");

    try {
      const before = editingBooking;
      const saved = editingId
        ? await BooklyBookings.update(editingId, result.data, editingSnapshot)
        : await BooklyBookings.create(organization.id, result.data);

      storeBooking(saved);
      if (!before) selectView("current"); // новую запись сразу видно в предстоящих
      updateDashboard();
      renderList();
      closeModals();
      emitChange();
      afterBookingChange(before, saved);
    } catch (error) {
      BooklyBookingsErrors.logError("save", error);
      showFormError(
        BooklyBookingsErrors.fromError(error, {
          isReschedule: editingId
            ? BooklyBookings.isReschedule(editingSnapshot, result.data)
            : false,
        })
      );
    } finally {
      BooklyAuthUI.setButtonLoading(els.formSubmit, false, "Сохранение…", editingId ? "Сохранить" : "Добавить");
    }
  }

  async function handleCancelConfirm() {
    if (!cancelTargetId) return;
    BooklyAuthUI.setButtonLoading(els.cancelConfirm, true, "Отмена…", "Отменить запись");

    try {
      const before = findBooking(cancelTargetId);
      const updated = await BooklyBookings.setStatus(cancelTargetId, "canceled");
      storeBooking(updated);
      updateDashboard();
      renderList();
      closeModals();
      emitChange();
      afterBookingChange(before, updated);
    } catch (error) {
      BooklyBookingsErrors.logError("cancel", error);
      alert(BooklyBookingsErrors.fromError(error));
    } finally {
      BooklyAuthUI.setButtonLoading(els.cancelConfirm, false, "Отмена…", "Отменить запись");
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTargetId) return;
    BooklyAuthUI.setButtonLoading(els.deleteConfirm, true, "Удаление…", "Удалить");

    try {
      const before = findBooking(deleteTargetId);
      await BooklyBookings.remove(deleteTargetId);
      bookings = bookings.filter((item) => item.id !== deleteTargetId);
      past = past.filter((item) => item.id !== deleteTargetId);
      updateDashboard();
      renderList();
      closeModals();
      emitChange();
      afterBookingChange(before, null);
    } catch (error) {
      BooklyBookingsErrors.logError("delete", error);
      alert(BooklyBookingsErrors.fromError(error));
    } finally {
      BooklyAuthUI.setButtonLoading(els.deleteConfirm, false, "Удаление…", "Удалить");
    }
  }

  const ACTIVE_STATUSES = ["pending", "confirmed"];

  /**
   * После сохранения: уведомление мастеру в Telegram (через сервер)
   * и предложение написать клиенту в WhatsApp при переносе / отмене.
   */
  function afterBookingChange(before, after) {
    if (!before && after) {
      BooklyBookings.notifyChange("created", after.id);
    } else if (before && after) {
      BooklyBookings.notifyChange("updated", after.id, BooklyBookings.toNotifySnapshot(before));
    } else if (before) {
      BooklyBookings.notifyChange("deleted", before.id, BooklyBookings.toNotifySnapshot(before));
    }

    const kind = getClientChangeKind(before, after);
    if (kind) openClientNotify(kind, before, after);
  }

  function getClientChangeKind(before, after) {
    const today = BooklyBookingsSlots.formatDateLocal(new Date());

    // Запись создана в кабинете (клиент позвонил) — отправить подтверждение и ссылку.
    if (!before) {
      return after && ACTIVE_STATUSES.includes(after.status) && after.booking_date >= today
        ? "created"
        : null;
    }

    if (!ACTIVE_STATUSES.includes(before.status)) return null;

    // О визите, который уже закончился, клиенту не пишут «ваша запись отменена».
    if (!after || after.status === "canceled") {
      return BooklyBookings.isOver(before) ? null : "canceled";
    }

    if (!ACTIVE_STATUSES.includes(after.status) || after.booking_date < today) return null;

    const moved =
      before.staff_id !== after.staff_id ||
      before.booking_date !== after.booking_date ||
      BooklyBookingsSlots.formatTimeForInput(before.start_time) !==
        BooklyBookingsSlots.formatTimeForInput(after.start_time);

    return moved ? "rescheduled" : null;
  }

  /** Номер для wa.me: только цифры, казахстанские 8XXXXXXXXXX → 7XXXXXXXXXX. */
  function toWhatsAppNumber(phone) {
    let digits = String(phone || "").replace(/\D/g, "");
    if (digits.length === 11 && digits.startsWith("8")) digits = `7${digits.slice(1)}`;
    if (digits.length === 10) digits = `7${digits}`;
    return digits.length >= 11 && digits.length <= 15 ? digits : "";
  }

  function formatDateLong(dateStr) {
    const [y, m, d] = String(dateStr).split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("ru-RU", {
      weekday: "short",
      day: "numeric",
      month: "long",
    });
  }

  function buildClientMessage(kind, before, after) {
    const orgName = organization?.public_name || organization?.name || "";
    const booking = kind === "canceled" ? before : after;
    const name = String(booking.client_name || "").trim();
    const greeting = name ? `Здравствуйте, ${name}!` : "Здравствуйте!";
    const when = `${formatDateLong(booking.booking_date)} в ${BooklyBookingsSlots.formatTimeForInput(booking.start_time)}`;
    const service = booking.services?.name || "";

    const staffName = booking.staff?.name || "";
    const manageUrl = booking.manage_token ? `${window.location.origin}/b/${booking.manage_token}` : "";
    const manageLine = manageUrl ? ` Перенести или отменить: ${manageUrl}` : "";

    if (kind === "created") {
      return (
        `${greeting} Вы записаны в «${orgName}»: ${when}` +
        `${service ? ` — ${service}` : ""}${staffName ? `, мастер ${staffName}` : ""}.` +
        manageLine
      );
    }

    if (kind === "rescheduled") {
      return (
        `${greeting} Ваша запись в «${orgName}» перенесена на ${when}` +
        `${service ? ` — ${service}` : ""}${staffName ? `, мастер ${staffName}` : ""}.` +
        (manageLine || " Если время не подходит, ответьте на это сообщение.")
      );
    }

    const bookUrl = organization?.slug ? `${window.location.origin}/book/${organization.slug}` : "";
    return (
      `${greeting} Ваша запись в «${orgName}» на ${when}${service ? ` (${service})` : ""} отменена. ` +
      (bookUrl
        ? `Записаться на другое время: ${bookUrl}`
        : "Чтобы записаться на другое время, ответьте на это сообщение.")
    );
  }

  function describeStaffNotice(staffId) {
    const member = staffMembers.find((item) => item.id === staffId);
    if (!member) return "";
    return member.telegram_chat_id
      ? `Мастер ${member.name} получит уведомление в Telegram.`
      : `Мастер ${member.name} не подключён к Telegram — предупредите его сами.`;
  }

  function openClientNotify(kind, before, after) {
    const modal = document.getElementById("client-notify-modal");
    if (!modal) return;

    const booking = kind === "canceled" ? before : after;
    const message = buildClientMessage(kind, before, after);
    const waNumber = toWhatsAppNumber(booking.client_phone);

    document.getElementById("client-notify-title").textContent =
      { canceled: "Запись отменена", rescheduled: "Запись перенесена", created: "Запись создана" }[kind];
    const clientInTelegram = Boolean((kind === "canceled" ? before : after)?.client_telegram_chat_id);
    document.getElementById("client-notify-staff").textContent = [
      describeStaffNotice(kind === "canceled" ? before.staff_id : after.staff_id),
      clientInTelegram ? "Клиент подключён к Telegram-боту и получит сообщение автоматически." : "",
    ]
      .filter(Boolean)
      .join(" ");
    document.getElementById("client-notify-preview").textContent = message;

    const hint = document.getElementById("client-notify-hint");
    hint.hidden = Boolean(waNumber);
    hint.textContent = waNumber ? "" : "Телефон клиента не указан — WhatsApp предложит выбрать чат.";

    const link = document.getElementById("client-notify-whatsapp");
    link.href = `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`;
    link.onclick = () => setTimeout(closeClientNotify, 0);

    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
  }

  function closeClientNotify() {
    const modal = document.getElementById("client-notify-modal");
    modal?.classList.remove("is-open");
    modal?.setAttribute("aria-hidden", "true");
  }

  function showFormError(message) {
    if (!els.formError) return;
    els.formError.textContent = message;
    els.formError.hidden = false;
  }

  function hideFormError() {
    if (!els.formError) return;
    els.formError.textContent = "";
    els.formError.hidden = true;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  return { init, refresh: loadBookings, openCreate, openEdit };
})();
