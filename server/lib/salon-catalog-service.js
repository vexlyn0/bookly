/**
 * Поиск салонов для страницы /salony на сайте.
 *
 * Кого показывать, решает база: get_salon_catalog() (миграция 032) отдаёт только салоны,
 * которые сами включили показ и где сейчас можно записаться. Здесь этот список лежит минуту
 * в памяти, и поиск идёт по нему: как быстро ни печатай в строке, база этого не чувствует.
 */

const { getSupabaseAdmin } = require("./supabase-admin");
const { findCity, getBusinessTypeLabel } = require("../../public/js/org/constants");

const CACHE_MS = 60 * 1000;
const PAGE_SIZE = 24;
const MAX_QUERY = 80;
const DEFAULT_BRAND_COLOR = "#534AB7";
/** Вымышленный салон для пробной записи: в списке он всегда ниже настоящих. */
const DEMO_SLUG = "demo";

// ---------------------------------------------------------------------------
// Сравнение слов
// ---------------------------------------------------------------------------

/** Казахские буквы и «ё» → похожие русские: «Қарағанды» и «Караганды» — одно слово. */
const TO_RUSSIAN = { ә: "а", ғ: "г", қ: "к", ң: "н", ө: "о", ұ: "у", ү: "у", һ: "х", і: "и", ё: "е" };

/** Русские буквы → латиница: запрос «ару» находит «Aru Beauty». */
const TO_LATIN = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "i", к: "k",
  л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h",
  ц: "c", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/** Текст в виде, в котором его можно сравнивать: одна раскладка, без регистра и знаков. */
function searchText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[әғқңөұүһіё]/g, (letter) => TO_RUSSIAN[letter])
    .replace(/[а-я]/g, (letter) => TO_LATIN[letter])
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Слова запроса без окончаний: «стрижки» находят «Стрижка», «барбершопы» — «Барбершоп». */
function searchWords(query) {
  return searchText(query)
    .split(" ")
    .filter(Boolean)
    .map((word) => (word.length > 4 && word.replace(/[aeiouy]+$/, "")) || word);
}

/** Одну-две буквы ищем только в начале слов, иначе «ар» найдёт и «бАРбершоп». */
function hasWord(text, word) {
  return word.length < 3 ? ` ${text}`.includes(` ${word}`) : text.includes(word);
}

// ---------------------------------------------------------------------------
// Каталог
// ---------------------------------------------------------------------------

/** «Алматы, Абая 10»: город дописываем, только если его ещё нет в адресе. */
function placeOf(city, address) {
  const text = String(address ?? "").trim();
  if (!text) return city.label;
  const known = [city.label, city.labelKk].some((name) => searchText(text).includes(searchText(name)));
  return known ? text : `${city.label}, ${text}`;
}

/** Строка из базы → салон для поиска. Поля card уходят посетителю, остальное — только для сравнения. */
function prepareSalon(row) {
  const city = findCity(row.city);
  if (!city || !row.slug) return null;

  const typeLabel = getBusinessTypeLabel(row.business_type);
  const services = Array.isArray(row.services) ? row.services : [];

  return {
    city,
    type: { value: row.business_type, label: typeLabel },
    nameText: searchText(row.name),
    // «салон» пишут, когда ищут любой: пусть находит и барбершоп, и частного мастера
    allText: searchText(["салон", row.name, typeLabel, city.label, city.labelKk, row.address, ...services].join(" ")),
    card: {
      slug: row.slug,
      name: row.name,
      type_label: typeLabel,
      place: placeOf(city, row.address),
      logo_url: /^https:\/\//.test(String(row.logo_url || "")) ? row.logo_url : "",
      brand_color: /^#[0-9a-f]{6}$/i.test(String(row.brand_color || "")) ? row.brand_color : DEFAULT_BRAND_COLOR,
      services: services.slice(0, 3),
    },
  };
}

const isDemo = (salon) => Number(salon.card.slug === DEMO_SLUG);

function prepareCatalog(rows) {
  return (rows || [])
    .map(prepareSalon)
    .filter(Boolean)
    .sort((a, b) => isDemo(a) - isDemo(b) || a.card.name.localeCompare(b.card.name, "ru"));
}

/** Города и виды услуг, которые в каталоге правда есть, — чтобы фильтр не вёл в пустоту. */
function optionsOf(items) {
  const byValue = new Map(items.map((item) => [item.value, { value: item.value, label: item.label }]));
  return [...byValue.values()].sort((a, b) => a.label.localeCompare(b.label, "ru"));
}

function searchCatalog(catalog, { q = "", city = "", type = "", offset = 0 } = {}) {
  const words = searchWords(q);
  const matches = (text) => words.every((word) => hasWord(text, word));

  // Неизвестный город или вид (старая ссылка, опечатка) — просто нет такого фильтра
  const inCity = findCity(city);
  const ofType = catalog.some((salon) => salon.type.value === type) ? type : "";

  const found = catalog.filter(
    (salon) => (!inCity || salon.city === inCity) && (!ofType || salon.type.value === ofType) && matches(salon.allText)
  );
  // Сначала те, у кого запрос в названии, потом совпадения по услуге, городу и адресу
  const ordered = [...found.filter((s) => matches(s.nameText)), ...found.filter((s) => !matches(s.nameText))];

  return {
    total: found.length,
    salons: ordered.slice(offset, offset + PAGE_SIZE).map((salon) => salon.card),
    // Город из ссылки остаётся в списке, даже если салонов в нём ещё нет
    cities: optionsOf([...catalog.map((salon) => salon.city), inCity].filter(Boolean)),
    types: optionsOf(catalog.map((salon) => salon.type)),
  };
}

// ---------------------------------------------------------------------------
// Загрузка из базы
// ---------------------------------------------------------------------------

let cache = null;
let loading = null;

async function loadCatalog() {
  const { data, error } = await getSupabaseAdmin().rpc("get_salon_catalog");
  if (error) {
    // PGRST202 — в базе нет функции: не выполнена миграция 032
    console.error("[salon-catalog] load failed:", error.code || "unknown");
    const failure = new Error("Поиск салонов сейчас недоступен. Попробуйте позже");
    failure.code = "CATALOG_UNAVAILABLE";
    failure.status = 503;
    throw failure;
  }
  cache = { loadedAt: Date.now(), catalog: prepareCatalog(data) };
  return cache.catalog;
}

async function getCatalog() {
  if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache.catalog;

  // Несколько посетителей сразу ждут один запрос к базе, а не шлют каждый свой
  loading = loading || loadCatalog().finally(() => (loading = null));
  try {
    return await loading;
  } catch (error) {
    if (cache) return cache.catalog; // база моргнула — отдаём прошлый список
    throw error;
  }
}

/** Поиск по параметрам из адреса: ?q=маникюр&city=almaty&type=nail_studio&offset=24 */
async function searchSalons(query = {}) {
  return searchCatalog(await getCatalog(), {
    q: String(query.q ?? "").slice(0, MAX_QUERY),
    city: String(query.city ?? ""),
    type: String(query.type ?? ""),
    offset: Math.max(0, Math.trunc(Number(query.offset)) || 0),
  });
}

function resetCatalogCache() {
  cache = null;
  loading = null;
}

module.exports = { searchSalons, searchCatalog, prepareCatalog, searchText, resetCatalogCache, PAGE_SIZE };
