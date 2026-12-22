/**
 * Jazyl — показ салона в поиске на сайте (раздел «Онлайн-запись», карточка «Поиск салонов»).
 *
 * Город и галочка загружаются отдельным запросом: если в базе ещё не выполнена миграция 032,
 * не появится только эта карточка, а остальной кабинет продолжит работать.
 */
window.BooklyCatalog = (() => {
  let organization = null;
  const els = {};

  function showMessage(target, text) {
    els.error.hidden = true;
    els.success.hidden = true;
    if (!target) return;
    target.textContent = text;
    target.hidden = false;
  }

  function fill(row) {
    els.city.value = row.city || "";
    els.visible.checked = row.catalog_visible === true;
  }

  async function load() {
    const supabase = await BooklyAuth.getClient();
    const { data, error } = await supabase
      .from("organizations")
      .select("city, catalog_visible")
      .eq("id", organization.id)
      .single();
    if (error) throw error;
    fill(data);
    els.card.hidden = false;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    showMessage();
    BooklyAuthUI.clearFieldErrors(els.form);

    if (els.visible.checked && !els.city.value) {
      BooklyAuthUI.setFieldError(els.city, "Выберите город: по нему вас будут искать.");
      return;
    }

    BooklyAuthUI.setButtonLoading(els.submit, true, "Сохранение…", "Сохранить");
    try {
      const supabase = await BooklyAuth.getClient();
      const { data, error } = await supabase
        .from("organizations")
        .update({ city: els.city.value || null, catalog_visible: els.visible.checked })
        .eq("id", organization.id)
        .select("city, catalog_visible")
        .single();
      if (error) throw error;
      fill(data);
      showMessage(
        els.success,
        data.catalog_visible ? "Сохранено. Салон появится в поиске через минуту." : "Сохранено. В поиске салона нет."
      );
    } catch {
      showMessage(els.error, "Не удалось сохранить. Попробуйте ещё раз.");
    } finally {
      BooklyAuthUI.setButtonLoading(els.submit, false, "Сохранение…", "Сохранить");
    }
  }

  function init(org) {
    organization = org;
    els.card = document.getElementById("catalog-card");
    els.form = document.getElementById("catalog-form");
    // Настройки салона меняет только владелец (так же решает база)
    if (!els.card || !els.form || organization.role !== "owner") return;

    els.city = els.form.elements.namedItem("city");
    els.visible = els.form.elements.namedItem("catalog_visible");
    els.submit = document.getElementById("catalog-submit");
    els.error = document.getElementById("catalog-error");
    els.success = document.getElementById("catalog-success");

    BooklyOrgConstants.populateCitySelect(els.city);
    els.form.addEventListener("submit", handleSubmit);
    load().catch((error) => BooklyAuth.log?.("[Catalog] load failed", error?.code || "unknown"));
  }

  return { init };
})();
