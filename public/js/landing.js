/**
 * Bookly — главная страница
 */

(() => {
  // Ссылки из писем Supabase (сброс пароля, вход по ссылке, подтверждение почты),
  // если они открылись на главной, переносим туда, где их обработают.
  const authHash = window.location.hash.slice(1);
  if (/(^|&)type=recovery(&|$)/.test(authHash)) {
    window.location.replace(`/reset-password${window.location.hash}`);
    return;
  }
  if (/(^|&)(access_token|error_code)=/.test(authHash)) {
    window.location.replace(`/login${window.location.hash}`);
    return;
  }

  const header = document.getElementById("header");
  const burger = document.getElementById("burger");
  const nav = document.getElementById("nav");
  const faqList = document.getElementById("faq-list");

  /* Шапка при скролле */
  const onScroll = () => {
    if (!header) return;
    header.classList.toggle("is-scrolled", window.scrollY > 8);
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* Мобильное меню */
  if (burger && nav) {
    burger.addEventListener("click", () => {
      const isOpen = nav.classList.toggle("is-open");
      burger.classList.toggle("is-open", isOpen);
      burger.setAttribute("aria-expanded", String(isOpen));
    });

    // Пункт с выпадающим списком (.nav__trigger) меню не закрывает — он раскрывает список.
    nav.querySelectorAll(".nav__link:not(.nav__trigger), .nav__item").forEach((link) => {
      link.addEventListener("click", () => {
        nav.classList.remove("is-open");
        burger.classList.remove("is-open");
        burger.setAttribute("aria-expanded", "false");
      });
    });
  }

  /* FAQ-аккордеон */
  if (faqList) {
    faqList.addEventListener("click", (event) => {
      const button = event.target.closest(".faq-item__question");
      if (!button) return;

      const item = button.closest(".faq-item");
      const isOpen = item.classList.contains("is-open");

      faqList.querySelectorAll(".faq-item").forEach((faqItem) => {
        faqItem.classList.remove("is-open");
        faqItem.querySelector(".faq-item__question")?.setAttribute("aria-expanded", "false");
      });

      if (!isOpen) {
        item.classList.add("is-open");
        button.setAttribute("aria-expanded", "true");
      }
    });
  }

  /* Reveal при скролле. Прячем (is-pending) только то, что ниже первого экрана:
     первый экран виден сразу, а без скрипта — вся страница.
     is-shown — элемент уже на экране (по нему, например, ставится штамп на талоне Pro). */
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const reveals = [...document.querySelectorAll(".reveal")];
  const show = (el) => {
    el.classList.remove("is-pending");
    el.classList.add("is-shown");
  };

  if (reduceMotion || !("IntersectionObserver" in window)) {
    reveals.forEach(show);
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            show(entry.target);
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );

    reveals.forEach((el) => {
      if (el.getBoundingClientRect().top > window.innerHeight) el.classList.add("is-pending");
      observer.observe(el);
    });
  }

  /* Первый экран: новые записи «печатаются» одна за другой, прошлая отрывается.
     Только пока первый экран виден и мышь не на талоне — чтобы его можно было прочитать. */
  const slipsBox = document.querySelector("[data-slips]");
  const slips = slipsBox ? [...slipsBox.querySelectorAll(".slip")] : [];

  if (slips.length > 1 && !reduceMotion) {
    let current = 0;
    let onScreen = true;
    let hovered = false;

    const next = () => {
      const prev = slips[current];
      current = (current + 1) % slips.length;
      const slip = slips[current];
      prev.classList.replace("is-active", "is-leaving");
      prev.setAttribute("aria-hidden", "true");
      slip.classList.remove("is-leaving");
      slip.classList.add("is-active");
      slip.removeAttribute("aria-hidden");
    };

    setInterval(() => {
      if (onScreen && !hovered && !document.hidden) next();
    }, 4200);

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
      }).observe(slipsBox);
    }
    slipsBox.addEventListener("mouseenter", () => {
      hovered = true;
    });
    slipsBox.addEventListener("mouseleave", () => {
      hovered = false;
    });
  }

  /* «Один день мастера»: красная линия на полях дописывается вслед за прокруткой,
     точки событий, до которых она дошла, закрашиваются. */
  const day = document.querySelector(".day__list");

  if (day && !reduceMotion) {
    const items = [...day.querySelectorAll(".day__item")];
    let queued = false;

    const update = () => {
      queued = false;
      const rect = day.getBoundingClientRect();
      const reach = Math.min(Math.max(window.innerHeight * 0.62 - rect.top, 0), rect.height + 24);
      day.style.setProperty("--fill", `${reach}px`);
      items.forEach((item) => item.classList.toggle("is-on", item.offsetTop + 26 <= reach));
    };
    const schedule = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(update);
    };

    day.classList.add("day__list--live");
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
  }
})();
