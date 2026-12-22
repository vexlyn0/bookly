/**
 * Jazyl — страница «Найти салон» (/salony): поиск по названию, услуге и городу.
 *
 * Названия и адреса пишут сами салоны, поэтому на страницу они попадают только как текст
 * (textContent), а не как HTML: тег в названии останется просто буквами.
 */
(() => {
  const root = document.getElementById("salons");
  const form = document.getElementById("finder");
  if (!root || !form) return;

  /** Пусто — API на этом же адресе; на сайте сборка подставляет сюда адрес приложения. */
  const APP = root.dataset.app;
  /** Этот салон вымышленный: на нём пробуют запись. На карточке это видно сразу. */
  const DEMO = "demo";
  const TYPING_PAUSE = 300;
  /** Быстрый ответ показываем сразу, без мигания заглушек; дольше — видно, что идёт загрузка. */
  const LOADING_AFTER = 200;
  /** Сервер после простоя просыпается не сразу: сначала предупреждаем, потом сдаёмся. */
  const SLOW_AFTER = 4000;
  const GIVE_UP_AFTER = 45000;

  const query = form.elements.namedItem("q");
  const city = form.elements.namedItem("city");
  const types = document.getElementById("finder-types");
  const count = document.getElementById("salons-count");
  const reset = document.getElementById("salons-reset");
  const list = document.getElementById("salons-list");
  const more = document.getElementById("salons-more");

  const state = { q: "", city: "", type: "" };
  let shown = 0;
  let request = null;
  let typing = 0;

  // -------------------------------------------------------------------------
  // Мелочи
  // -------------------------------------------------------------------------

  function el(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function salonsWord(n) {
    const tens = n % 100;
    const ones = n % 10;
    if (ones === 1 && tens !== 11) return "салон";
    if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14)) return "салона";
    return "салонов";
  }

  function params(extra = {}) {
    return new URLSearchParams(Object.entries({ ...state, ...extra }).filter(([, value]) => value));
  }

  const hasFilters = () => Boolean(state.q || state.city || state.type);

  /** Поиск виден в адресе: ссылкой можно поделиться, а «Назад» вернёт те же результаты. */
  function saveToUrl() {
    const search = params().toString();
    history.replaceState(null, "", search ? `?${search}` : location.pathname);
  }

  // -------------------------------------------------------------------------
  // Карточки
  // -------------------------------------------------------------------------

  function avatar(salon) {
    const box = el("span", "salon-card__logo");
    box.style.background = salon.brand_color;
    box.setAttribute("aria-hidden", "true");
    const initial = salon.name.trim().charAt(0).toUpperCase();
    if (!salon.logo_url) {
      box.textContent = initial;
      return box;
    }
    const img = el("img");
    img.src = salon.logo_url;
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => (box.textContent = initial));
    box.append(img);
    return box;
  }

  function card(salon) {
    const isDemo = salon.slug === DEMO;
    const link = el("a", "ticket salon-card");
    link.href = `${APP}/book/${encodeURIComponent(salon.slug)}`;

    const title = el("span", "salon-card__title");
    title.append(el("span", "salon-card__type", salon.type_label), el("b", "salon-card__name", salon.name));
    const head = el("span", "salon-card__head");
    head.append(avatar(salon), title);
    if (isDemo) head.append(el("span", "stamp salon-card__stamp", "Демо"));

    const main = el("span", "ticket__main salon-card__main");
    main.append(head, el("span", "salon-card__place", salon.place));
    if (salon.services.length) main.append(el("span", "salon-card__services", salon.services.join(" · ")));

    if (isDemo) main.append(el("span", "salon-card__note", "Вымышленный салон для пробной записи"));

    const stub = el("span", "ticket__stub salon-card__stub", isDemo ? "Попробовать" : "Записаться");
    const arrow = el("span", "btn__arrow", "→");
    arrow.setAttribute("aria-hidden", "true");
    stub.append(arrow);

    link.append(main, stub);
    return link;
  }

  function message(title, text, action) {
    const box = el("div", "salons__empty");
    box.append(el("h3", "", title), el("p", "", text), action);
    return box;
  }

  function button(label, onClick) {
    const node = el("button", "btn btn--light", label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  function demoLink() {
    const link = el("a", "btn btn--light", "Открыть демо-салон");
    link.href = `${APP}/book/${DEMO}`;
    return link;
  }

  // -------------------------------------------------------------------------
  // Состояния страницы
  // -------------------------------------------------------------------------

  function renderLoading() {
    count.textContent = "Загружаем салоны…";
    more.hidden = true;
    list.replaceChildren(...[1, 2, 3].map(() => el("span", "salon-card--loading")));
  }

  function renderFilters(data) {
    city.replaceChildren(
      new Option("Любой", ""),
      ...data.cities.map((item) => new Option(item.label, item.value))
    );
    city.value = state.city;
    if (!city.value) city.value = state.city = "";

    if (!data.types.some((item) => item.value === state.type)) state.type = "";
    types.hidden = data.types.length < 2;
    types.replaceChildren(
      ...[{ value: "", label: "Все" }, ...data.types].map((item) => {
        const chip = el("button", "also__link finder__type", item.label);
        chip.type = "button";
        chip.dataset.type = item.value;
        chip.setAttribute("aria-pressed", String(item.value === state.type));
        return chip;
      })
    );
  }

  function renderResults(data, append) {
    renderFilters(data);
    reset.hidden = !hasFilters();

    if (!data.total) {
      more.hidden = true;
      count.textContent = hasFilters() ? "Ничего не нашли" : "Салоны только подключаются";
      list.replaceChildren(
        hasFilters()
          ? message(
              "Такого салона здесь пока нет",
              "Проверьте название или уберите фильтры. Возможно, салон ещё не подключился к Jazyl.",
              button("Показать все салоны", resetSearch)
            )
          : message(
              "Скоро здесь появятся первые салоны",
              "А пока можно посмотреть, как проходит запись, на демо-салоне.",
              demoLink()
            )
      );
      return;
    }

    const cards = data.salons.map(card);
    if (append) list.append(...cards);
    else list.replaceChildren(...cards);
    shown = (append ? shown : 0) + cards.length;
    count.textContent = `${hasFilters() ? "Нашли " : ""}${data.total} ${salonsWord(data.total)}`;
    more.hidden = shown >= data.total || !cards.length;
  }

  function renderError() {
    count.textContent = "Поиск не ответил";
    more.hidden = true;
    list.replaceChildren(
      message("Не получилось загрузить салоны", "Проверьте интернет и попробуйте ещё раз.", button("Повторить", () => load()))
    );
  }

  // -------------------------------------------------------------------------
  // Загрузка
  // -------------------------------------------------------------------------

  async function load({ append = false } = {}) {
    clearTimeout(typing);
    request?.abort(); // прошлый запрос больше не нужен: его ответ пришёл бы позже и подменил новый
    const current = (request = new AbortController());

    more.disabled = true;
    const loading = append ? 0 : setTimeout(renderLoading, LOADING_AFTER);
    const slow = setTimeout(() => (count.textContent = "Загружаем салоны, ещё немного…"), SLOW_AFTER);
    const giveUp = setTimeout(() => current.abort(), GIVE_UP_AFTER);

    try {
      const response = await fetch(`${APP}/api/public/salons?${params({ offset: append ? shown : 0 })}`, { signal: current.signal });
      const data = await response.json();
      if (!data.ok) throw new Error(data.code);
      if (request === current) renderResults(data, append);
    } catch {
      if (request === current) renderError();
    } finally {
      clearTimeout(loading);
      clearTimeout(slow);
      clearTimeout(giveUp);
      if (request === current) more.disabled = false;
    }
  }

  function search() {
    state.q = query.value.trim();
    saveToUrl();
    load();
  }

  /** На телефоне список начинается ниже экрана, и кажется, что поиск не сработал: подвигаем страницу. */
  function showResults(behavior) {
    const visible = window.innerHeight - list.getBoundingClientRect().top;
    if (visible < 120) form.scrollIntoView({ behavior, block: "start" });
  }

  function resetSearch() {
    query.value = city.value = "";
    state.city = state.type = "";
    search();
  }

  query.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(search, TYPING_PAUSE);
  });
  // Город запоминаем при выборе: до первого ответа список пуст, и город из ссылки потерялся бы
  city.addEventListener("change", () => {
    state.city = city.value;
    search();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    query.blur(); // на телефоне прячет клавиатуру, чтобы были видны результаты
    search();
    showResults();
  });
  types.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-type]");
    if (!chip) return;
    state.type = chip.dataset.type;
    search();
  });
  reset.addEventListener("click", resetSearch);
  more.addEventListener("click", () => load({ append: true }));

  const fromUrl = new URLSearchParams(location.search);
  state.q = query.value = (fromUrl.get("q") || "").slice(0, 80);
  state.city = fromUrl.get("city") || "";
  state.type = fromUrl.get("type") || "";
  load();
  if (hasFilters()) showResults("instant"); // пришли с поиском с главной или по ссылке
})();
