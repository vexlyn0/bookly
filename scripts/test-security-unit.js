/**
 * Unit-тесты защиты приложения: заголовки, CORS, лимиты по посетителю, ответы без текста ошибок базы.
 * База и Telegram не нужны: проверяются только ответы Express.
 *
 * Usage: npm run test:security-unit
 */

process.env.NODE_ENV = "test";
process.env.PUBLIC_APP_URL = "https://app.example.test";

const assert = require("assert");
const request = require("supertest");
const app = require("../server/app");
const { clientIp } = require("../server/lib/client-ip");

const BOOKING_URL = "/api/public/organizations/no-such-salon/bookings";

async function run(name, fn) {
  try {
    await fn();
    console.log("[OK]", name);
  } catch (error) {
    console.error("[FAIL]", name, "—", error.message);
    process.exit(1);
  }
}

function fakeReq(headers, ip) {
  return { ip, get: (name) => headers[name.toLowerCase()] };
}

(async () => {
  await run("заголовки безопасности на страницах", async () => {
    const res = await request(app).get("/login");
    assert.strictEqual(res.headers["x-frame-options"], "DENY");
    assert.match(res.headers["content-security-policy"], /frame-ancestors 'none'/);
    assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
    assert.strictEqual(res.headers["x-powered-by"], undefined);
  });

  await run("CORS: чужой сайт не получает разрешения, свой — получает", async () => {
    const evil = await request(app).get("/api/health").set("Origin", "https://evil.example");
    assert.strictEqual(evil.status, 200);
    assert.strictEqual(evil.headers["access-control-allow-origin"], undefined);

    const own = await request(app).get("/api/health").set("Origin", "https://app.example.test");
    assert.strictEqual(own.headers["access-control-allow-origin"], "https://app.example.test");
  });

  await run("IP посетителя: CF-Connecting-IP важнее, мусор игнорируется", async () => {
    assert.strictEqual(clientIp(fakeReq({ "cf-connecting-ip": "203.0.113.7" }, "10.0.0.1")), "203.0.113.7");
    assert.strictEqual(clientIp(fakeReq({ "cf-connecting-ip": "not-an-ip" }, "10.0.0.1")), "10.0.0.1");
    assert.strictEqual(clientIp(fakeReq({}, "2001:db8:1:2:3:4:5:6")), "2001:db8:1:2");
    assert.strictEqual(clientIp(fakeReq({}, undefined)), "unknown");
  });

  await run("лимит записи — свой у каждого посетителя", async () => {
    const hit = (ip) => request(app).post(BOOKING_URL).set("CF-Connecting-IP", ip).send({});
    const first = await hit("198.51.100.1");
    const second = await hit("198.51.100.1");
    const other = await hit("198.51.100.2");
    assert.strictEqual(Number(second.headers["ratelimit-remaining"]), Number(first.headers["ratelimit-remaining"]) - 1);
    assert.strictEqual(other.headers["ratelimit-remaining"], first.headers["ratelimit-remaining"]);
  });

  await run("некорректные id — 400 без обращения к базе", async () => {
    const staff = await request(app).get("/api/public/organizations/x/staff?service_id=abc'--");
    assert.strictEqual(staff.status, 400);
    const slots = await request(app).get("/api/public/organizations/x/slots?service_id=1&staff_id=2&date=3");
    assert.strictEqual(slots.status, 400);
  });

  await run("закрытые адреса без ключа недоступны", async () => {
    assert.strictEqual((await request(app).get("/api/admin/overview")).status, 401);
    assert.strictEqual((await request(app).get("/api/billing/payment-info")).status, 401);
    assert.ok([401, 404].includes((await request(app).get("/api/cron/reminders")).status));
    assert.ok([401, 404].includes((await request(app).post("/api/telegram/webhook").send({})).status));
    assert.strictEqual((await request(app).get("/.env")).status, 404);
  });

  console.log("\nВсе unit-тесты защиты пройдены.");
  process.exit(0);
})();
