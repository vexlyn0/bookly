/**
 * Unit-тесты списка записей в кабинете: предстоящие, прошедшие, чтение порциями.
 * Файлы кабинета браузерные, поэтому запускаем их в песочнице с заданным временем,
 * а запросы к базе собирает настоящий supabase-js и отдаёт в подменённый fetch.
 * Использование: npm run test:bookings-list-unit
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { createClient } = require("@supabase/supabase-js");

// «Сейчас»: вторник 22.12.2026, 09:05 (локальное время)
const NOW = new Date(2026, 11, 22, 9, 5);

class FixedDate extends Date {
  constructor(...args) {
    if (args.length) super(...args);
    else super(NOW.getTime());
  }
}

let requests = [];
let respond = () => [];

const supabase = createClient("http://db.test", "key", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (url) => {
      const { searchParams } = new URL(String(url));
      requests.push(searchParams);
      return new Response(JSON.stringify(respond(searchParams)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  },
});

function loadCabinet() {
  const sandbox = {
    Date: FixedDate,
    console,
    BooklyAuth: { getClient: async () => supabase, log() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ["constants.js", "slots.js", "client.js"]) {
    const full = path.join(__dirname, "../public/js/bookings", file);
    vm.runInContext(fs.readFileSync(full, "utf8"), sandbox, { filename: full });
  }
  return sandbox.BooklyBookings;
}

const bookings = loadCabinet();
const rows = (count) => Array.from({ length: count }, (_, i) => ({ id: `b${i}` }));

function reset(answer = () => []) {
  requests = [];
  respond = answer;
}

function ok(message) {
  console.log("[OK]", message);
}

function testIsOver() {
  const over = (booking_date, end_time) => bookings.isOver({ booking_date, end_time });

  assert.strictEqual(over("2026-12-21", "23:00:00"), true, "вчерашняя закончилась");
  assert.strictEqual(over("2026-12-22", "09:04:00"), true, "закончилась минуту назад");
  assert.strictEqual(over("2026-12-22", "09:05:00"), true, "заканчивается ровно сейчас");
  assert.strictEqual(over("2026-12-22", "09:06:00"), false, "идёт последнюю минуту");
  assert.strictEqual(over("2026-12-22", "18:00:00"), false, "ещё впереди сегодня");
  assert.strictEqual(over("2026-12-23", "08:00:00"), false, "завтрашняя, хотя час раньше нынешнего");
  assert.strictEqual(over("2027-01-01", "00:30:00"), false, "следующий год");
  ok("запись закончилась ровно тогда, когда наступило время окончания");
}

async function testListReadsEverything() {
  // База отдаёт не больше 1000 строк за раз: 2300 записей читаются за три запроса.
  const all = rows(2300);
  reset((params) => {
    const offset = Number(params.get("offset"));
    return all.slice(offset, offset + Number(params.get("limit")));
  });

  const result = await bookings.list("org1");
  assert.strictEqual(result.length, 2300);
  assert.strictEqual(new Set(result.map((item) => item.id)).size, 2300, "без повторов");
  assert.deepStrictEqual(requests.map((r) => r.get("offset")), ["0", "1000", "2000"]);
  assert.strictEqual(requests[0].get("organization_id"), "eq.org1");
  assert.strictEqual(requests[0].get("booking_date"), null, "без даты читаем всю историю");
  assert.strictEqual(requests[0].get("order"), "booking_date.asc,start_time.asc,id.asc");
  ok("больше 1000 записей читаются целиком");

  reset(() => rows(1000).slice(0, requests.length === 1 ? 1000 : 0));
  assert.strictEqual((await bookings.list("org1")).length, 1000, "ровно 1000: второй запрос пустой");
  assert.strictEqual(requests.length, 2);
  ok("ровно 1000 записей не зацикливают чтение");
}

async function testListFromDate() {
  reset(() => rows(3));
  assert.strictEqual((await bookings.list("org1", { from: "2026-12-22" })).length, 3);
  assert.strictEqual(requests.length, 1);
  assert.strictEqual(requests[0].get("booking_date"), "gte.2026-12-22");
  ok("для «Предстоящих» старые записи не загружаются");
}

async function testListPast() {
  reset(() => rows(31));
  let page = await bookings.listPast("org1");
  let params = requests[0];
  assert.deepStrictEqual(params.getAll("or"), [
    '(booking_date.lt.2026-12-22,and(booking_date.eq.2026-12-22,end_time.lte."09:05"))',
  ]);
  assert.strictEqual(params.get("organization_id"), "eq.org1");
  assert.strictEqual(params.get("order"), "booking_date.desc,start_time.desc,id.asc", "новые сверху");
  assert.strictEqual(params.get("offset"), "0");
  assert.strictEqual(params.get("limit"), "31");
  for (const name of ["status", "staff_id", "booking_date"]) {
    assert.strictEqual(params.get(name), null, `без фильтра ${name}`);
  }
  assert.strictEqual(page.items.length, 30, "лишнюю запись не показываем");
  assert.strictEqual(page.hasMore, true);
  ok("прошедшие: вчера и раньше, а из сегодняшних только закончившиеся");

  reset(() => rows(30));
  page = await bookings.listPast("org1", { offset: 30 });
  assert.strictEqual(requests[0].get("offset"), "30");
  assert.strictEqual(page.items.length, 30);
  assert.strictEqual(page.hasMore, false, "ровно 30: продолжения нет");
  ok("«Показать ещё» продолжает с нужного места и вовремя исчезает");

  reset();
  await bookings.listPast("org1", {
    search: " Айгуль ",
    status: "confirmed",
    staffId: "s1",
    date: "2026-12-10",
  });
  params = requests[0];
  assert.strictEqual(params.get("status"), "eq.confirmed");
  assert.strictEqual(params.get("staff_id"), "eq.s1");
  assert.strictEqual(params.get("booking_date"), "eq.2026-12-10");
  assert.strictEqual(params.getAll("or").length, 2, "условие о времени остаётся вместе с поиском");
  assert.strictEqual(params.getAll("or")[1], '(client_name.ilike."%айгуль%",client_phone.ilike."%айгуль%")');
  ok("фильтры и поиск проверяет база, по всей истории");
}

async function testSearchIsSafe() {
  assert.strictEqual(bookings.cleanSearch('  %_*\\"  '), "");
  assert.strictEqual(bookings.cleanSearch("+7 (777) 123-45-67"), "+7 (777) 123-45-67", "номер не портим");
  assert.strictEqual(bookings.cleanSearch(null), "");

  // Кавычка в поиске не может закрыть значение и дописать своё условие.
  reset();
  await bookings.listPast("org1", { search: 'а",status.eq.canceled,client_name.ilike."%' });
  assert.strictEqual(
    requests[0].getAll("or")[1],
    '(client_name.ilike."%а,status.eq.canceled,clientname.ilike.%",client_phone.ilike."%а,status.eq.canceled,clientname.ilike.%")'
  );

  reset();
  await bookings.listPast("org1", { search: "%" });
  assert.strictEqual(requests[0].getAll("or").length, 1, "поиск из одних знаков не ищет ничего лишнего");
  ok("знаки в поиске не ломают запрос");
}

async function testGet() {
  reset(() => [{ id: "b1", status: "completed" }]);
  assert.strictEqual((await bookings.get("b1")).status, "completed");
  assert.strictEqual(requests[0].get("id"), "eq.b1");

  reset(() => []);
  assert.strictEqual(await bookings.get("gone"), null, "удалённая запись");
  ok("одна запись читается из базы");
}

(async () => {
  testIsOver();
  await testListReadsEverything();
  await testListFromDate();
  await testListPast();
  await testSearchIsSafe();
  await testGet();
  console.log("\nВсе тесты списка записей пройдены.");
})().catch((error) => {
  console.error("[FAIL]", error);
  process.exit(1);
});
