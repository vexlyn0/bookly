/**
 * Bookly — типы бизнеса, часовые пояса и города.
 * Без сети: файл подключают и кабинет, и сервер (поиск салонов, server/lib/salon-catalog-service.js).
 */
(function (root) {
  // Типы, которые предлагаются при регистрации: только бьюти-сфера, для неё сделан Jazyl.
  // brows_lashes — миграция 030.
  const BUSINESS_TYPES = [
    { value: "beauty_salon", label: "Салон красоты" },
    { value: "nail_studio", label: "Маникюр и педикюр" },
    { value: "barbershop", label: "Барбершоп" },
    { value: "brows_lashes", label: "Брови и ресницы" },
    { value: "cosmetology", label: "Косметология" },
    { value: "massage", label: "Массаж и SPA" },
    { value: "tattoo", label: "Тату и пирсинг" },
    { value: "other", label: "Другие бьюти-услуги" },
  ];

  // Устаревшие типы: не предлагаются, но подписываются у уже созданных компаний
  const LEGACY_BUSINESS_TYPES = [
    { value: "coffee_shop", label: "Кофейня" },
    { value: "restaurant", label: "Ресторан" },
    { value: "dental", label: "Стоматология" },
    { value: "clinic", label: "Клиника" },
    { value: "fitness", label: "Фитнес и йога" },
    { value: "education", label: "Обучение и репетиторы" },
    { value: "auto_service", label: "Автосервис" },
  ];

  const TIMEZONES = [
    { value: "Asia/Almaty", label: "Казахстан (UTC+5)" },
    { value: "Asia/Tashkent", label: "Узбекистан (UTC+5)" },
    { value: "Asia/Bishkek", label: "Кыргызстан (UTC+6)" },
    { value: "Europe/Moscow", label: "Москва (UTC+3)" },
    { value: "Europe/Samara", label: "Самара (UTC+4)" },
    { value: "Asia/Yekaterinburg", label: "Екатеринбург (UTC+5)" },
    { value: "Asia/Omsk", label: "Омск (UTC+6)" },
    { value: "Asia/Novosibirsk", label: "Новосибирск (UTC+7)" },
  ];

  // Города для поиска салонов. value хранится в базе (organizations.city) — не менять.
  // Нужен ещё город — добавьте строку: латиница и дефисы, как требует миграция 032.
  const CITIES = [
    { value: "almaty", label: "Алматы", labelKk: "Алматы" },
    { value: "astana", label: "Астана", labelKk: "Астана" },
    { value: "shymkent", label: "Шымкент", labelKk: "Шымкент" },
    { value: "aksai", label: "Аксай", labelKk: "Ақсай" },
    { value: "aksu", label: "Аксу", labelKk: "Ақсу" },
    { value: "aktau", label: "Актау", labelKk: "Ақтау" },
    { value: "aktobe", label: "Актобе", labelKk: "Ақтөбе" },
    { value: "arkalyk", label: "Аркалык", labelKk: "Арқалық" },
    { value: "atyrau", label: "Атырау", labelKk: "Атырау" },
    { value: "balkhash", label: "Балхаш", labelKk: "Балқаш" },
    { value: "yesik", label: "Есик", labelKk: "Есік" },
    { value: "zhanaozen", label: "Жанаозен", labelKk: "Жаңаөзен" },
    { value: "zhezkazgan", label: "Жезказган", labelKk: "Жезқазған" },
    { value: "karaganda", label: "Караганда", labelKk: "Қарағанды" },
    { value: "kaskelen", label: "Каскелен", labelKk: "Қаскелең" },
    { value: "kentau", label: "Кентау", labelKk: "Кентау" },
    { value: "kokshetau", label: "Кокшетау", labelKk: "Көкшетау" },
    { value: "konaev", label: "Конаев", labelKk: "Қонаев" },
    { value: "kostanay", label: "Костанай", labelKk: "Қостанай" },
    { value: "kosshy", label: "Косшы", labelKk: "Қосшы" },
    { value: "kulsary", label: "Кульсары", labelKk: "Құлсары" },
    { value: "kyzylorda", label: "Кызылорда", labelKk: "Қызылорда" },
    { value: "lisakovsk", label: "Лисаковск", labelKk: "Лисаковск" },
    { value: "pavlodar", label: "Павлодар", labelKk: "Павлодар" },
    { value: "petropavlovsk", label: "Петропавловск", labelKk: "Петропавл" },
    { value: "ridder", label: "Риддер", labelKk: "Риддер" },
    { value: "rudny", label: "Рудный", labelKk: "Рудный" },
    { value: "saran", label: "Сарань", labelKk: "Саран" },
    { value: "saryagash", label: "Сарыагаш", labelKk: "Сарыағаш" },
    { value: "satpaev", label: "Сатпаев", labelKk: "Сәтбаев" },
    { value: "semey", label: "Семей", labelKk: "Семей" },
    { value: "stepnogorsk", label: "Степногорск", labelKk: "Степногорск" },
    { value: "taldykorgan", label: "Талдыкорган", labelKk: "Талдықорған" },
    { value: "talgar", label: "Талгар", labelKk: "Талғар" },
    { value: "taraz", label: "Тараз", labelKk: "Тараз" },
    { value: "temirtau", label: "Темиртау", labelKk: "Теміртау" },
    { value: "turkestan", label: "Туркестан", labelKk: "Түркістан" },
    { value: "uralsk", label: "Уральск", labelKk: "Орал" },
    { value: "ust-kamenogorsk", label: "Усть-Каменогорск", labelKk: "Өскемен" },
    { value: "shakhtinsk", label: "Шахтинск", labelKk: "Шахтинск" },
    { value: "shchuchinsk", label: "Щучинск", labelKk: "Щучинск" },
    { value: "ekibastuz", label: "Экибастуз", labelKk: "Екібастұз" },
  ];

  const BUSINESS_TYPE_LABELS = Object.fromEntries(
    [...BUSINESS_TYPES, ...LEGACY_BUSINESS_TYPES].map((item) => [item.value, item.label])
  );

  function getBusinessTypeLabel(value) {
    return BUSINESS_TYPE_LABELS[value] || value || "—";
  }

  function findCity(value) {
    return CITIES.find((item) => item.value === value) || null;
  }

  function populateCitySelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML =
      `<option value="">Не выбран</option>` +
      CITIES.map((item) => `<option value="${item.value}">${item.label}</option>`).join("");
  }

  function populateBusinessTypeSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = BUSINESS_TYPES.map(
      (item) => `<option value="${item.value}">${item.label}</option>`
    ).join("");
  }

  function populateTimezoneSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = TIMEZONES.map(
      (item) => `<option value="${item.value}">${item.label}</option>`
    ).join("");
    selectEl.value = "Asia/Almaty";
  }

  const api = {
    BUSINESS_TYPES,
    TIMEZONES,
    CITIES,
    findCity,
    getBusinessTypeLabel,
    populateBusinessTypeSelect,
    populateTimezoneSelect,
    populateCitySelect,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BooklyOrgConstants = api;
})(typeof window !== "undefined" ? window : globalThis);
