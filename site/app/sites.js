// Where the sites that work together live. The manifests, the networks and the pages name the
// same addresses, and a test checks that they all agree.

/** This project's site for the person who hit a bug. */
export const REPORTER = { name: "First Bad Release", home: "https://anandb71.github.io/first-bad-release/" };

/** This project's site for the maintainer who gets the report. It has an origin of its own. */
export const DESK = { name: "Can Reproduce", home: "https://can-reproduce.vercel.app/" };

/** Somebody else's site. */
export const ALREADY_DECIDED = { name: "Already Decided", home: "https://muratbhh222-hub.github.io/already-decided/" };

/** The address that opens a card on the page of one of the two sites. */
export const cardAddress = (page, packed) => {
  const address = new URL(page);
  address.hash = `card=${packed}`;
  return address.href;
};
