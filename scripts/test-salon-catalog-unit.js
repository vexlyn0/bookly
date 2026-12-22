/**
 * Unit-тесты поиска салонов: сравнение слов, фильтры, кеш и ответ API (без Supabase и сети)
 * Использование: npm run test:salon-catalog-unit
 */

process.env.NODE_ENV = "test";

const assert = require("assert");
const request = require("supertest");

const config = require("../server/config");
config.siteUrl = "https://site.example.test";

// --- Подмена базы: строки, которые вернула бы get_salon_catalog() -----------------

const ROWS = [
  { slug: "aru", name: "Aru Beauty", business_type: "beauty_salon", city: "almaty", address: "Абая 10", services: ["Маникюр", "Педикюр", "Укладка", "Брови"] },
  { slug: "borodach", name: "Бородач", business_type: "barbershop", city: "almaty", address: "г. Алматы, Достык 5", services: ["Стрижка мужская"] },
  { slug: "dana", name: "Дана, мастер маникюра", business_type: "nail_studio", city: "ust-kamenogorsk", address: null, services: ["Маникюр с покрытием"] },
  { slug: "qala", name: "Қала Style", business_type: "beauty_salon", city: "karaganda", address: "Бухар-Жырау 1", services: ["Стрижка женская"] },
];

const db = { calls: 0, rows: ROWS, error: null };
require("../server/lib/supabase-admin").getSupabaseAdmin = () => ({
  rpc: async (name) => {
    assert.strictEqual(name, "get_salon_catalog");
    db.calls += 1;
    return db.error ? { data: null, error: db.error } : { data: db.rows, error: null };
  },
});

const { searchCatalog, prepareCatalog, searchText, resetCatalogCache, PAGE_SIZE } = require("../server/lib/salon-catalog-service");
const { CITIES } = require("../public/js/org/constants");
const { SITE_PAGE } = require("../server/middleware/canonical-host");
const app = require("../server/app");

const catalog = prepareCatalog(ROWS);
const find = (options) => searchCatalog(catalog, options).salons.map((salon) => salon.slug);

async function run(name, fn) {
  try {
    await fn();
    console.log("[OK]", name);
  } catch (error) {
    console.error("[FAIL]", name, "—", error.message);
    process.exit(1);
  }
}

(async () => {
  await run("сравнение: регистр, знаки, казахские буквы и латиница", () => {
    assert.strictEqual(searchText("  Қарағанды! "), searchText("караганды"));
    assert.strictEqual(searchText("Aru"), searchText("ару"));
    assert.strictEqual(searchText("г. Алматы"), "g almaty");
    assert.strictEqual(searchText(null), "");
  });

  await run("поиск по названию: кириллицей, латиницей, по-казахски", () => {
    assert.deepStrictEqual(find({ q: "ару" }), ["aru"]);
    assert.deepStrictEqual(find({ q: "ARU beauty" }), ["aru"]);
    assert.deepStrictEqual(find({ q: "кала" }), ["qala"]);
  });

  await run("поиск по услуге и виду, с другими окончаниями", () => {
    assert.deepStrictEqual(find({ q: "стрижки" }).sort(), ["borodach", "qala"]);
    assert.deepStrictEqual(find({ q: "барбершопы" }), ["borodach"]);
    assert.deepStrictEqual(find({ q: "маникюр алматы" }), ["aru"]);
  });

  await run("поиск по городу в строке: по-русски и по-казахски", () => {
    assert.deepStrictEqual(find({ q: "Усть-Каменогорск" }), ["dana"]);
    assert.deepStrictEqual(find({ q: "Өскемен" }), ["dana"]);
    assert.deepStrictEqual(find({ q: "Караганда" }), ["qala"]);
    assert.deepStrictEqual(find({ q: "Қарағанды" }), ["qala"]);
  });

  await run("«салон» находит всех, лишнее не находится", () => {
    assert.strictEqual(find({ q: "салон" }).length, ROWS.length);
    assert.strictEqual(find({ q: "салоны" }).length, ROWS.length);
    assert.deepStrictEqual(find({ q: "ро" }), []); // «боРОдач»: короткое — только с начала слова
    assert.deepStrictEqual(find({ q: "автосервис" }), []);
    assert.deepStrictEqual(find({ q: "%_'\"<script>" }), []);
    assert.strictEqual(find({ q: "!!!" }).length, ROWS.length);
  });

  await run("совпадение в названии — выше совпадения по услуге", () => {
    assert.deepStrictEqual(find({ q: "маникюр" }), ["dana", "aru"]);
  });

  await run("демо-салон вымышленный, поэтому он ниже настоящих", () => {
    const demo = { ...ROWS[0], slug: "demo", name: "AAA" };
    const slugs = searchCatalog(prepareCatalog([demo, ...ROWS])).salons.map((salon) => salon.slug);
    assert.strictEqual(slugs.length, ROWS.length + 1);
    assert.strictEqual(slugs.at(-1), "demo");
  });

  await run("фильтры: город, вид, неизвестные значения", () => {
    assert.deepStrictEqual(find({ city: "almaty" }).sort(), ["aru", "borodach"]);
    assert.deepStrictEqual(find({ city: "almaty", type: "barbershop" }), ["borodach"]);
    assert.strictEqual(find({ city: "no-such-city" }).length, ROWS.length);
    assert.strictEqual(find({ type: "no-such-type" }).length, ROWS.length);

    const all = searchCatalog(catalog);
    assert.deepStrictEqual(all.cities.map((c) => c.label), ["Алматы", "Караганда", "Усть-Каменогорск"]);
    assert.deepStrictEqual(all.types.map((t) => t.value).sort(), ["barbershop", "beauty_salon", "nail_studio"]);

    // Город из ссылки, где салонов пока нет: пусто, но в списке он остаётся выбранным
    const empty = searchCatalog(catalog, { city: "aktau" });
    assert.strictEqual(empty.total, 0);
    assert.ok(empty.cities.some((c) => c.value === "aktau"));
  });

  await run("адрес: город не повторяется дважды", () => {
    const place = Object.fromEntries(catalog.map((salon) => [salon.card.slug, salon.card.place]));
    assert.strictEqual(place.aru, "Алматы, Абая 10");
    assert.strictEqual(place.borodach, "г. Алматы, Достык 5");
    assert.strictEqual(place.dana, "Усть-Каменогорск");
  });

  await run("страницы по 24 салона, без повторов", () => {
    const many = prepareCatalog(Array.from({ length: 30 }, (_, i) => ({ ...ROWS[0], slug: `s${i}`, name: `Салон ${i}` })));
    const first = searchCatalog(many);
    const second = searchCatalog(many, { offset: PAGE_SIZE });
    assert.strictEqual(first.total, 30);
    assert.strictEqual(first.salons.length, 24);
    assert.strictEqual(second.salons.length, 6);
    assert.strictEqual(new Set([...first.salons, ...second.salons].map((s) => s.slug)).size, 30);
  });

  await run("города: ключи подходят под проверку в базе и не повторяются", () => {
    for (const item of CITIES) assert.match(item.value, /^[a-z][a-z-]{1,39}$/, item.label);
    assert.strictEqual(new Set(CITIES.map((item) => item.value)).size, CITIES.length);
    assert.ok(CITIES.every((item) => item.label && item.labelKk));
  });

  await run("API: только открытые поля, мусор из базы отброшен", async () => {
    resetCatalogCache();
    db.rows = [
      { ...ROWS[0], id: "secret-id", phone: "+7 701 111 22 33", kaspi_phone: "+7 701 111 22 33", logo_url: "javascript:alert(1)", brand_color: "red;x" },
      { ...ROWS[1], city: "unknown" },
    ];
    const res = await request(app).get("/api/public/salons");
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.total, 1);
    const [salon] = res.body.salons;
    assert.deepStrictEqual(Object.keys(salon).sort(), ["brand_color", "logo_url", "name", "place", "services", "slug", "type_label"]);
    assert.strictEqual(salon.logo_url, "");
    assert.strictEqual(salon.brand_color, "#534AB7");
    assert.deepStrictEqual(salon.services, ["Маникюр", "Педикюр", "Укладка"]);
    assert.ok(!JSON.stringify(res.body).includes("701"), "телефон не уходит посетителю");
  });

  await run("API: параметры из адреса, в том числе странные", async () => {
    db.rows = ROWS;
    resetCatalogCache();
    const byCity = await request(app).get("/api/public/salons").query({ q: "стрижка", city: "karaganda" });
    assert.deepStrictEqual(byCity.body.salons.map((s) => s.slug), ["qala"]);
    for (const url of ["?offset=-5", "?offset=abc", "?offset=1e999", "?q[a]=1", "?city=a&city=b", `?q=${"ж".repeat(500)}`]) {
      const res = await request(app).get(`/api/public/salons${encodeURI(url)}`);
      assert.strictEqual(res.status, 200, url);
    }
  });

  await run("база спрашивается раз в минуту, а не на каждую букву", async () => {
    resetCatalogCache();
    db.calls = 0;
    await Promise.all(["м", "ма", "ман"].map((q) => request(app).get("/api/public/salons").query({ q })));
    await request(app).get("/api/public/salons");
    assert.strictEqual(db.calls, 1);
  });

  await run("сбой базы: есть прошлый список — показываем его, нет — понятная ошибка", async () => {
    const realNow = Date.now;
    const realError = console.error;
    console.error = () => {};
    try {
      db.error = { code: "PGRST202", message: "function public.get_salon_catalog() not found" };
      Date.now = () => realNow() + 5 * 60 * 1000;
      const stale = await request(app).get("/api/public/salons");
      assert.strictEqual(stale.body.total, ROWS.length);

      resetCatalogCache();
      const failed = await request(app).get("/api/public/salons");
      assert.strictEqual(failed.status, 503);
      assert.strictEqual(failed.body.code, "CATALOG_UNAVAILABLE");
      assert.ok(!JSON.stringify(failed.body).includes("get_salon_catalog"), "текст базы не уходит посетителю");

      db.error = null;
      assert.strictEqual((await request(app).get("/api/public/salons")).status, 200, "после сбоя поиск оживает сам");
    } finally {
      Date.now = realNow;
      console.error = realError;
      db.error = null;
    }
  });

  await run("запросы пускаем с сайта (и с www), с чужих адресов — нет", async () => {
    const allowed = async (origin) =>
      (await request(app).get("/api/public/salons").set("Origin", origin)).headers["access-control-allow-origin"];
    assert.strictEqual(await allowed("https://site.example.test"), "https://site.example.test");
    assert.strictEqual(await allowed("https://www.site.example.test"), "https://www.site.example.test");
    assert.strictEqual(await allowed("https://evil.example"), undefined);
  });

  await run("страница /salony собирается и живёт на сайте, а не в приложении", async () => {
    const page = await request(app).get("/salony").set("Host", "localhost");
    assert.strictEqual(page.status, 200);
    assert.match(page.text, /id="finder"/);
    assert.match(page.text, /\/js\/salons\.js/);
    assert.ok(SITE_PAGE.test("/salony"));
    assert.ok(!SITE_PAGE.test("/salony-x"));
  });

  console.log("\nВсе unit-тесты поиска салонов пройдены.");
  process.exit(0);
})();
