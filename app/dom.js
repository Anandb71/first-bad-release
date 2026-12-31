// Builds page elements from plain data. Text always goes in as text, never as HTML, since
// much of it comes from packages, release notes and cards made by strangers.

export function el(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (name === "class") element.className = value;
    else if (name === "data") Object.assign(element.dataset, value);
    else if (name in element && typeof value !== "string") element[name] = value;
    else element.setAttribute(name, value === true ? "" : value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

export const byId = (id) => document.getElementById(id);

/**
 * Let the arrow keys, Home and End go from button to button in a list, which is one stop for
 * the Tab key. choose(item) is called for the li they land on.
 */
export function walkWithKeys(list, choose) {
  list.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const buttons = [...list.querySelectorAll("button:enabled")];
    const at = buttons.indexOf(event.target);
    const next = event.key === "Home" ? buttons[0] : event.key === "End" ? buttons.at(-1) : step && buttons[at + step];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.focus();
    choose(next.closest("li"));
  });
}

/** Mark one button of such a list as the open one, by a test on its li. */
export function markOpen(list, isOpen) {
  for (const button of list.querySelectorAll("button")) {
    const open = isOpen(button.closest("li"));
    button.setAttribute("aria-pressed", String(open));
    button.tabIndex = open ? 0 : -1;
  }
}

/** Copy text, and say on the button whether it worked. */
export async function copyFrom(button, text) {
  const label = button.dataset.label ??= button.textContent;
  let said = "Copied";
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    said = "Could not copy";
  }
  button.textContent = said;
  clearTimeout(Number(button.dataset.timer));
  button.dataset.timer = setTimeout(() => { button.textContent = label; }, 1800);
}

export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
