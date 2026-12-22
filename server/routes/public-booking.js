/**
 * Публичные API-маршруты онлайн-записи
 */

const { Router } = require("express");
const {
  requirePublicOrganization,
  toPublicOrganization,
  getPublicProfile,
  getPublicServices,
  getPublicStaff,
  getPublicSlots,
  createPublicBooking,
  createPhoneVerification,
} = require("../lib/public-booking-service");
const { bookingCreateLimiter } = require("../middleware/booking-rate-limit");
const clientManage = require("../lib/client-manage-service");
const phoneVerification = require("../lib/phone-verification-service");
const { searchSalons } = require("../lib/salon-catalog-service");

const rateLimit = require("express-rate-limit");
const config = require("../config");
const { clientIp } = require("../lib/client-ip");

const verificationCreateLimiter =
  process.env.BOOKLY_DISABLE_BOOKING_RATE_LIMIT === "1"
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 10,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: clientIp,
        handler: (req, res) => {
          res.status(429).json({
            ok: false,
            code: "TOO_MANY_BOOKING_ATTEMPTS",
            message: "Слишком много попыток. Попробуйте позже",
          });
        },
      });

/** Чтение страницы записи (салон, услуги, мастера, окошки): защита от перебора и перегрузки базы. */
const publicReadLimiter =
  process.env.BOOKLY_DISABLE_BOOKING_RATE_LIMIT === "1"
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 5 * 60 * 1000,
        max: 600,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: clientIp,
        skip: (req) => req.method !== "GET",
        handler: (req, res) => {
          res.status(429).json({
            ok: false,
            code: "TOO_MANY_REQUESTS",
            message: "Слишком много запросов. Попробуйте через несколько минут",
          });
        },
      });

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Адрес приложения для ссылок в сообщениях. Берём из настроек (PUBLIC_APP_URL), а не из
 * заголовка Host — его присылает посетитель, и ссылка в Telegram могла бы вести на чужой сайт.
 */
function getBaseUrl(req) {
  if (config.publicUrl) return config.publicUrl;
  const proto = String(req.get("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim();
  return `${proto}://${req.get("host")}`;
}

const router = Router();

router.use(publicReadLimiter);

function sendError(res, error) {
  // Ошибка без status — не наша (база, сеть): её текст посетителю не показываем.
  if (!error?.status) {
    console.error("[public-booking]", error?.code || error?.name || "unknown");
    return res.status(500).json({
      ok: false,
      code: "INTERNAL_ERROR",
      message: "Не удалось выполнить запрос. Попробуйте позже",
    });
  }

  const status = error.status;
  const code = error.code || "VALIDATION_ERROR";
  const message = error.message || "Не удалось выполнить запрос";

  if (status >= 500) {
    console.error("[public-booking]", code);
  } else {
    console.warn("[public-booking]", code);
  }

  return res.status(status).json({
    ok: false,
    code,
    message,
  });
}

/** Поиск салонов для страницы /salony: ?q=маникюр&city=almaty&type=nail_studio&offset=24 */
router.get("/salons", async (req, res) => {
  try {
    return res.json({ ok: true, ...(await searchSalons(req.query)) });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/organizations/:slug", async (req, res) => {
  try {
    const organization = await requirePublicOrganization(req.params.slug);
    return res.json({
      ok: true,
      organization: { ...toPublicOrganization(organization), ...(await getPublicProfile(organization)) },
    });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/organizations/:slug/services", async (req, res) => {
  try {
    const services = await getPublicServices(req.params.slug);
    return res.json({ ok: true, services });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/organizations/:slug/staff", async (req, res) => {
  try {
    const serviceId = String(req.query.service_id || "").trim();
    if (!UUID_PATTERN.test(serviceId)) {
      return res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "service_id обязателен",
      });
    }

    const staff = await getPublicStaff(req.params.slug, serviceId);
    return res.json({ ok: true, staff });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/organizations/:slug/slots", async (req, res) => {
  try {
    const serviceId = String(req.query.service_id || "").trim();
    const staffId = String(req.query.staff_id || "").trim();
    const date = String(req.query.date || "").trim();
    if (!UUID_PATTERN.test(serviceId) || !UUID_PATTERN.test(staffId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({
        ok: false,
        code: "VALIDATION_ERROR",
        message: "service_id, staff_id и date обязательны",
      });
    }
    const result = await getPublicSlots(req.params.slug, { serviceId, staffId, date });
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post(
  "/organizations/:slug/bookings",
  bookingCreateLimiter,
  async (req, res) => {
    try {
      const honeypotFilled = Boolean(String(req.body?.website || "").trim());
      const result = await createPublicBooking(req.params.slug, req.body, {
        honeypotFilled,
        baseUrl: getBaseUrl(req),
      });
      return res.status(201).json(result);
    } catch (error) {
      return sendError(res, error);
    }
  }
);

// Подтверждение номера через Telegram-бота
router.post("/organizations/:slug/phone-verifications", verificationCreateLimiter, async (req, res) => {
  try {
    const result = await createPhoneVerification(req.params.slug, req.body || {});
    return res.status(201).json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/phone-verifications/:token", async (req, res) => {
  try {
    const result = await phoneVerification.getStatus(req.params.token);
    res.set("Cache-Control", "no-store");
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

// Личная ссылка клиента на запись: просмотр, отмена, перенос.
router.get("/manage/:token", async (req, res) => {
  try {
    const result = await clientManage.getManageInfo(req.params.token);
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.get("/manage/:token/slots", async (req, res) => {
  try {
    const result = await clientManage.getManageSlots(req.params.token, String(req.query.date || "").trim());
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/manage/:token/cancel", bookingCreateLimiter, async (req, res) => {
  try {
    const result = await clientManage.cancelByToken(req.params.token);
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/manage/:token/prepay-claim", bookingCreateLimiter, async (req, res) => {
  try {
    const result = await clientManage.claimPrepayByToken(req.params.token);
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post("/manage/:token/reschedule", bookingCreateLimiter, async (req, res) => {
  try {
    const result = await clientManage.rescheduleByToken(req.params.token, req.body || {});
    return res.json({ ok: true, ...result });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;
