/**
 * IP посетителя для ограничения частоты запросов.
 *
 * Render стоит за Cloudflare: без этого у всех посетителей был бы один IP (адрес прокси)
 * и один общий лимит — десять запросов от одного человека закрывали бы запись всем салонам.
 *
 * CF-Connecting-IP ставит сам Cloudflare и перезаписывает то, что прислал посетитель, поэтому
 * подделать его нельзя. Если заголовка нет (локальный запуск), берём req.ip — с учётом
 * «trust proxy» в server/app.js.
 */

const net = require("net");

function normalize(ip) {
  const value = String(ip || "").trim();
  if (!net.isIP(value)) return "";
  // IPv6: у одного абонента целая подсеть /64 — считаем её одним посетителем
  if (net.isIPv6(value) && !value.startsWith("::ffff:")) {
    return value.split(":").slice(0, 4).join(":");
  }
  return value;
}

let sourceLogged = false;

function clientIp(req) {
  const fromCloudflare = normalize(req.get("cf-connecting-ip"));
  if (!sourceLogged) {
    sourceLogged = true;
    console.log(`[rate-limit] IP посетителя берём из: ${fromCloudflare ? "CF-Connecting-IP" : "req.ip"}`);
  }
  return fromCloudflare || normalize(req.ip) || "unknown";
}

module.exports = { clientIp };
