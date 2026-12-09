let nextListId = 0;
const legacyWidgets = new WeakMap<HTMLSelectElement, SearchableSelectController>();

export type SearchableSelectController = {
  sync: () => void;
  destroy: () => void;
};

export function mountSearchableSelect(select: HTMLSelectElement, wrapper: HTMLElement, { searchable = true }: { searchable?: boolean } = {}): SearchableSelectController {
  const listId = `searchable-select-list-${++nextListId}`;
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "searchable-select-trigger";
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-controls", listId);
  trigger.setAttribute("aria-expanded", "false");

  const selectedText = document.createElement("span");
  selectedText.className = "searchable-select-value";
  const arrow = document.createElement("span");
  arrow.className = "searchable-select-arrow";
  arrow.setAttribute("aria-hidden", "true");
  trigger.append(selectedText, arrow);
  wrapper.append(trigger);

  const popup = document.createElement("div");
  popup.className = "searchable-select-popup";
  popup.hidden = true;
  const search = document.createElement("input");
  search.type = "search";
  search.className = "searchable-select-search";
  search.placeholder = "Search…";
  search.autocomplete = "off";
  search.setAttribute("role", "combobox");
  search.setAttribute("aria-autocomplete", "list");
  search.setAttribute("aria-controls", listId);
  search.setAttribute("aria-expanded", "true");
  const list = document.createElement("div");
  list.id = listId;
  list.className = "searchable-select-list";
  list.setAttribute("role", "listbox");
  if (searchable) popup.append(search);
  else list.tabIndex = -1;
  popup.append(list);
  const keyboardTarget = searchable ? search : list;
  (wrapper.closest('[data-select-popup-root]') || document.body).append(popup);

  const label = select.getAttribute("aria-label")
    || select.labels?.[0]?.firstChild?.textContent?.trim()
    || wrapper.parentElement?.querySelector("label")?.textContent?.trim()
    || "Select option";
  search.setAttribute("aria-label", `Search ${label}`);
  list.setAttribute("aria-label", label);
  select.classList.add("searchable-select-native");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");

  let visibleOptions: HTMLOptionElement[] = [];
  let activeIndex = -1;
  let open = false;

  function renderOptions() {
    const query = searchable ? search.value.trim().toLocaleLowerCase() : "";
    visibleOptions = Array.from(select.options).filter(option => !option.disabled && option.text.toLocaleLowerCase().includes(query));
    activeIndex = Math.max(0, visibleOptions.findIndex(option => option.value === select.value));
    list.replaceChildren();
    if (visibleOptions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "searchable-select-empty";
      empty.textContent = "No matching options";
      list.append(empty);
      keyboardTarget.removeAttribute("aria-activedescendant");
      return;
    }
    visibleOptions.forEach((option, index) => {
      const item = document.createElement("div");
      item.id = `${listId}-option-${index}`;
      item.className = "searchable-select-option";
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(option.value === select.value));
      item.textContent = option.text;
      item.addEventListener("pointermove", () => setActive(index, false));
      item.addEventListener("click", () => choose(option));
      list.append(item);
    });
    setActive(activeIndex, false);
  }

  function setActive(index: number, scroll: boolean) {
    if (visibleOptions.length === 0) return;
    activeIndex = (index + visibleOptions.length) % visibleOptions.length;
    Array.from(list.children).forEach((item, itemIndex) => item.classList.toggle("is-active", itemIndex === activeIndex));
    const item = list.children[activeIndex] as HTMLElement;
    keyboardTarget.setAttribute("aria-activedescendant", item.id);
    if (scroll) item.scrollIntoView({ block: "nearest" });
  }

  function positionPopup() {
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(rect.width, window.innerWidth - 16);
    const below = window.innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    const placeAbove = below < 220 && above > below;
    popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    popup.style.width = `${width}px`;
    popup.style.maxHeight = `${Math.max(100, Math.min(300, (placeAbove ? above : below) - 8))}px`;
    popup.style.top = placeAbove ? "auto" : `${rect.bottom + 4}px`;
    popup.style.bottom = placeAbove ? `${window.innerHeight - rect.top + 4}px` : "auto";
  }

  function close(focusTrigger = false) {
    if (!open) return;
    open = false;
    popup.hidden = true;
    wrapper.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    search.value = "";
    document.removeEventListener("pointerdown", onOutsidePointerDown);
    document.removeEventListener("scroll", positionPopup, true);
    window.removeEventListener("resize", positionPopup);
    if (focusTrigger) trigger.focus();
  }

  function openPopup() {
    if (select.disabled) return;
    open = true;
    renderOptions();
    popup.hidden = false;
    wrapper.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    positionPopup();
    setActive(activeIndex, true);
    document.addEventListener("pointerdown", onOutsidePointerDown);
    document.addEventListener("scroll", positionPopup, true);
    window.addEventListener("resize", positionPopup);
    keyboardTarget.focus();
  }

  function onTriggerClick() {
    if (open) close();
    else openPopup();
  }

  function choose(option: HTMLOptionElement) {
    if (select.value !== option.value) {
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    sync();
    close(true);
  }

  function onOutsidePointerDown(event: PointerEvent) {
    if (!wrapper.contains(event.target as Node) && !popup.contains(event.target as Node)) close();
  }

  function onTriggerKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openPopup();
    }
  }

  function onSearchKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); close(true); }
    else if (event.key === "ArrowDown") { event.preventDefault(); setActive(activeIndex + 1, true); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive(activeIndex - 1, true); }
    else if (event.key === "Home") { event.preventDefault(); setActive(0, true); }
    else if (event.key === "End") { event.preventDefault(); setActive(visibleOptions.length - 1, true); }
    else if ((event.key === "Enter" || (!searchable && event.key === " ")) && visibleOptions[activeIndex]) { event.preventDefault(); choose(visibleOptions[activeIndex]); }
    else if (event.key === "Tab") close(true);
  }

  function sync() {
    const selected = select.selectedOptions[0];
    selectedText.textContent = selected?.text || "Choose an option…";
    trigger.setAttribute("aria-label", `${label}: ${selectedText.textContent}`);
    trigger.disabled = select.disabled;
    if (select.disabled) close();
    else if (open) renderOptions();
  }

  trigger.addEventListener("click", onTriggerClick);
  trigger.addEventListener("keydown", onTriggerKeyDown);
  search.addEventListener("input", renderOptions);
  keyboardTarget.addEventListener("keydown", onSearchKeyDown);
  select.addEventListener("change", sync);
  sync();

  return {
    sync,
    destroy() {
      close();
      trigger.removeEventListener("click", onTriggerClick);
      trigger.removeEventListener("keydown", onTriggerKeyDown);
      search.removeEventListener("input", renderOptions);
      keyboardTarget.removeEventListener("keydown", onSearchKeyDown);
      select.removeEventListener("change", sync);
      select.classList.remove("searchable-select-native");
      select.removeAttribute("aria-hidden");
      select.removeAttribute("tabindex");
      trigger.remove();
      popup.remove();
    },
  };
}

export function enhanceSearchableSelects(root: HTMLElement): () => void {
  const selects = Array.from(root.querySelectorAll("select"));
  selects.forEach(select => {
    const wrapper = document.createElement("div");
    wrapper.className = "searchable-select";
    select.before(wrapper);
    wrapper.append(select);
    legacyWidgets.set(select, mountSearchableSelect(select, wrapper));
  });
  return () => disposeSearchableSelects(root);
}

export function disposeSearchableSelects(root: HTMLElement) {
  root.querySelectorAll("select").forEach(select => {
    legacyWidgets.get(select)?.destroy();
    legacyWidgets.delete(select);
  });
}
