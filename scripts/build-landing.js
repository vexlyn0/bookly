/**
 * Jazyl — статическая сборка сайта (главная, «Возможности», «Кому подойдёт», «Студия», правовые страницы)
 * для Cloudflare Pages. Кабинет и запись остаются на Render: ссылки на них ведут на APP_URL.
 *
 * Usage: node scripts/build-landing.js
 *   SITE_URL — адрес сайта (по умолчанию https://vibesales.kz)
 *   APP_URL  — адрес приложения на Render (по умолчанию https://app.vibesales.kz)
 *   Результат — папка dist/landing (её и публикует Cloudflare Pages).
 */

const fs = require("fs");
const path = require("path");

const SITE_URL = (process.env.SITE_URL || "https://vibesales.kz").replace(/\/+$/, "");
const APP_URL = (process.env.APP_URL || "https://app.vibesales.kz").replace(/\/+$/, "");

const config = require("../server/config");

// После загрузки .env, который мог задать свои адреса: canonical и sitemap указывают на сайт,
// адрес страницы записи в примерах — на приложение.
config.siteUrl = SITE_URL;
config.publicUrl = APP_URL;
const site = require("../server/site/render");
const studio = require("../server/site/studio");
const blog = require("../server/site/blog");
const salons = require("../server/site/salons");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "dist", "landing");

// Пути приложения: на статическом сайте их нет — уводим на Render
const APP_PATHS = ["register", "login", "app", "onboarding", "admin", "book", "b", "forgot-password", "reset-password"];
const appLink = new RegExp(`(href=["']|location\\.replace\\(\`)/(${APP_PATHS.join("|")})(?=[/"'?#\`$])`, "g");

/** Ссылки на приложение и адрес API для поиска салонов — на Render. */
function toApp(text) {
  return text.replace(appLink, `$1${APP_URL}/$2`).replace(/data-app=""/g, `data-app="${APP_URL}"`);
}

function write(relPath, content) {
  const file = path.join(OUT, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function copyDir(rel) {
  fs.cpSync(path.join(config.publicDir, rel), path.join(OUT, rel), { recursive: true });
}

function renderPath(p) {
  if (p === "/") {
    return site.renderHome(fs.readFileSync(path.join(config.publicDir, "index.html"), "utf8"));
  }
  if (p === salons.SALONS_PATH) return salons.renderSalonsPage();
  const [, section, slug, variant] = p.split("/");
  if (section === "vozmozhnosti") return site.renderFeature(site.findFeature(slug));
  if (section === "dlya") return site.renderAudience(site.findAudience(slug));
  if (section === "stati") return slug ? blog.renderArticle(blog.findArticle(slug)) : blog.renderArticlesHub();
  if (section === "studiya") {
    if (!slug) return studio.renderStudioHub();
    const tool = studio.findTool(slug);
    return studio.renderStudioTool(tool, variant ? studio.findVariant(tool, variant) : null);
  }
  return site.renderLegal(site.findLegal(p));
}

fs.rmSync(OUT, { recursive: true, force: true });

const paths = site.sitePaths();
for (const p of paths) {
  write(p === "/" ? "index.html" : `${p.slice(1)}.html`, toApp(renderPath(p)));
}

copyDir("css");
copyDir("img");
copyDir(path.join("js", "tools"));
copyDir(path.join("js", "vendor"));
for (const file of ["config.js", "site.js", "salons.js", "landing-i18n.js", "metrika.js"]) copyDir(path.join("js", file));
write(path.join("js", "landing.js"), toApp(fs.readFileSync(path.join(config.publicDir, "js", "landing.js"), "utf8")));
for (const file of ["favicon.svg", "favicon.ico", "favicon-48.png", "favicon-32.png", "apple-touch-icon.png", "icon-512.png", "og-image.png", "site.webmanifest"]) copyDir(file);

const urls = paths.map((p) => `  <url><loc>${site.absoluteUrl(p)}</loc></url>`).join("\n");
write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
);
// Набрали vibesales.kz/app и т.п. — переадресуем в приложение (иначе Pages покажет главную)
write(
  "_redirects",
  [
    ...APP_PATHS.flatMap((p) => [`/${p} ${APP_URL}/${p} 301`, `/${p}/* ${APP_URL}/${p}/:splat 301`]),
    // Старые адреса «Инструментов» → Студия
    ...studio.TOOLS.map((t) => `/instrumenty/${t.oldSlug} /studiya/${t.slug} 301`),
    "/instrumenty /studiya 301",
  ].join("\n") + "\n"
);
// Заголовки безопасности для Cloudflare Pages (те же, что ставит приложение в server/app.js)
write(
  "_headers",
  [
    "/*",
    "  X-Frame-Options: DENY",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
    "  Strict-Transport-Security: max-age=15552000",
    "",
  ].join("\n")
);
write("404.html", toApp(site.renderNotFound()));
write("robots.txt", ["User-agent: *", "Allow: /", `Sitemap: ${SITE_URL}/sitemap.xml`, ""].join("\n"));

console.log(`Сайт собран: ${paths.length} страниц → ${path.relative(ROOT, OUT)} (приложение: ${APP_URL})`);
