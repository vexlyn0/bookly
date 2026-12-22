/**
 * Jazyl — страница «Найти салон» (/salony): поиск салонов, которые включили показ в кабинете.
 *
 * Сайт статичный, а салоны меняются каждый день, поэтому список загружает браузер
 * (public/js/salons.js) из приложения: GET /api/public/salons. Адрес приложения — в data-app:
 * пусто значит «тот же адрес», для сайта его подставляет scripts/build-landing.js.
 */

const { renderPage, breadcrumbSchema } = require("./render");

const SALONS_PATH = "/salony";

function renderSalonsPage() {
  const body = `
    <section class="page-hero finder-hero">
      <div class="container">
        <nav class="crumbs" aria-label="Навигация">
          <a href="/">Главная</a><span>/</span><span>Найти салон</span>
        </nav>
        <h1 class="page-hero__title">Найдите салон и&nbsp;запишитесь онлайн</h1>
        <p class="page-hero__lead">Мастера и время выбираете сами. Без звонков и регистрации.</p>

        <form class="ticket ticket--side finder" id="finder" action="${SALONS_PATH}" method="get" role="search">
          <div class="ticket__main finder__fields">
            <label class="finder__field">
              <span class="finder__label">Название или услуга</span>
              <input class="finder__input" type="search" name="q" maxlength="80" autocomplete="off" placeholder="Например, маникюр">
            </label>
            <label class="finder__field finder__field--city">
              <span class="finder__label">Город</span>
              <select class="finder__input" name="city"><option value="">Любой</option></select>
            </label>
          </div>
          <button class="ticket__stub finder__submit" type="submit">Найти</button>
        </form>

        <div class="also finder__types" id="finder-types" role="group" aria-label="Вид услуг" hidden></div>
      </div>
    </section>

    <section class="section section--tight salons" id="salons" data-app="">
      <div class="container">
        <div class="salons__head">
          <h2 class="salons__count" id="salons-count" aria-live="polite">Загружаем салоны…</h2>
          <button class="salons__reset" id="salons-reset" type="button" hidden>Сбросить поиск</button>
        </div>
        <div class="salons__list" id="salons-list"></div>
        <div class="salons__more"><button class="btn btn--light" id="salons-more" type="button" hidden>Показать ещё</button></div>
        <noscript><p>Для поиска нужен JavaScript. Если у вас есть ссылка от салона, записаться можно по ней.</p></noscript>
      </div>
    </section>

    <section class="cta">
      <div class="container">
        <div class="cta__card reveal">
          <h2 class="cta__title">У вас салон? Вас тоже могут найти здесь</h2>
          <p class="cta__text">Подключите онлайн-запись и включите «Поиск салонов» в кабинете. До 5 мастеров это бесплатно.</p>
          <div class="cta__actions">
            <a href="/register" class="btn btn--light btn--lg" data-guest>Подключить салон</a>
            <a href="/app" class="btn btn--light btn--lg" data-user hidden>Мой кабинет</a>
          </div>
        </div>
      </div>
    </section>`;

  return renderPage({
    path: SALONS_PATH,
    title: "Найти салон и записаться онлайн в Казахстане | Jazyl",
    description:
      "Салоны красоты, барбершопы и частные мастера Казахстана с онлайн-записью. Ищите по названию, услуге и городу, выбирайте время сами: без звонков и регистрации.",
    body,
    scripts: ["/js/salons.js"],
    schema: [breadcrumbSchema([["Jazyl", "/"], ["Найти салон", SALONS_PATH]])],
  });
}

module.exports = { renderSalonsPage, SALONS_PATH };
