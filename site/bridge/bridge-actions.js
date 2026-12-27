// What agents on other sites can ask of this one. Their page loads this file in a hidden
// frame on this site's origin, so the sweep runs in their visitor's browser, in the same
// sandbox as here.
//
// All of it is public information about public packages, and none of it changes anything,
// so every site may call it. What a visitor does on this site's own page stays there.

import { Bench } from "../app/bench.js";
import { sharedReads, sweepWithoutPage } from "../app/shared-actions.js";

const EVERY_SITE = ["*"];

export function registerActions(actions) {
  const bench = new Bench();
  for (const action of [...sharedReads(bench), sweepWithoutPage(bench)]) {
    actions.register({ ...action, availability: "bridge", callerOrigins: EVERY_SITE });
  }
}
