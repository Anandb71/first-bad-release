// Starts the card desk's chat in the page. The rest of the page works without it.

import { startChat } from "../site/app/chat.js";

await startChat({
  site: new URL("./", import.meta.url).href,
  name: "card desk",
  greeting: "Give me a repro card, its link or what is in its file, and I run it again on every release. The site's own code decides whether it is accepted. I can explain the decision and read the test with you.",
  otherwise: "Checking a card on this page still works.",
});
