// Keeps the visitor's model key in the tab they typed it in.
//
// The chat's runtime saves a key in localStorage. Every page on the same origin can read that,
// and all projects of one GitHub account share the origin account.github.io. On localhost it
// writes a cookie too, which every other server on that computer gets to see.
//
// The runtime is the challenge's, copied unchanged. So it gets the tab's own sessionStorage
// under the name localStorage, and a cookie jar that keeps nothing. No other tab can read a
// key that is kept that way, and it is gone when the tab closes. What stays possible: a
// project on the same origin that is opened in this very tab can read it until then.

const PROFILES = "nsweb-byok-profiles-v1";
const COOKIE = "nsweb_byok_profiles_v1";

/** What the runtime says about a saved key, and what is true here. */
export const CORRECTIONS = [
  ["Your key is saved in this browser.", "Your key stays in this tab and is gone when you close it."],
  ["Your new key is saved in this browser for this site.", "Your new key stays in this tab and is gone when you close it."],
  ["Saved setups are kept in this browser for this site.", "Saved setups stay in this tab and are gone when you close it."],
  ["Saved setups are kept in this browser and mirrored to a local cookie, so they follow nsDeploy across localhost ports.", "Saved setups stay in this tab and are gone when you close it."],
];

/**
 * Do it, before the runtime loads. A key that an earlier visit left where others can read it
 * moves into this tab. Gives false when this browser does not allow it, so that the page can
 * warn the visitor.
 */
export function keepKeyInTab(view = window) {
  let tab;
  let shared;
  try {
    ({ sessionStorage: tab, localStorage: shared } = view);
  } catch {
    // Where the page may store nothing at all, no key can be left behind either.
    return true;
  }
  try {
    if (shared !== tab) {
      const left = shared.getItem(PROFILES);
      if (left !== null && tab.getItem(PROFILES) === null) tab.setItem(PROFILES, left);
      shared.removeItem(PROFILES);
      Object.defineProperty(view, "localStorage", { configurable: true, enumerable: true, get: () => tab });
    }
    view.document.cookie = `${COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
    Object.defineProperty(view.document, "cookie", { configurable: true, get: () => "", set: () => {} });
    return view.localStorage === tab;
  } catch {
    return false;
  }
}

export const corrected = (text) => CORRECTIONS.reduce((said, [wrong, right]) => said.replaceAll(wrong, right), text);

/** Correct those sentences wherever the runtime writes one of them, now and later. */
export function sayWhereTheKeyIs(app) {
  const mend = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const said = corrected(node.data);
      if (said !== node.data) node.data = said;
      return;
    }
    if (node.title && node.title !== corrected(node.title)) node.title = corrected(node.title);
    node.childNodes.forEach(mend);
  };
  new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) (type === "childList" ? addedNodes : [target]).forEach(mend);
  }).observe(app, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["title"] });
  mend(app);
}
