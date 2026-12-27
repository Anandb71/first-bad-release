// A stand-in for a language model, so the bug desk can be tried and tested without a key.
//
// This is a script, not a model. It knows the two example bugs, follows the steps in the
// agents' instructions, and takes every fact it gives from the results of the tools it
// called. It shows that the agents, the tools and the questions work together. It says
// nothing about how well a real model writes a test.
//
// Usage: npm run mock           listens on http://127.0.0.1:8181/v1
//        npm run mock -- 9001   uses another port

import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { EXAMPLES } from "../site/app/examples.js";

export const MODEL = "scripted-stand-in";

const say = (text) => ({ text, calls: [] });
const call = (name, args = {}) => ({ text: "", calls: [{ name, args }] });

/**
 * Decide the next step of a conversation, in the shape of a chat completions request.
 *
 * Gives {text, calls}: an answer, or the tools to call first.
 */
export function nextStep({ messages, tools = [] }) {
  const offered = new Set(tools.map((tool) => tool.function.name));
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  const said = String(messages[lastUser]?.content ?? "");
  // The newest result of each tool since the visitor last wrote.
  const got = {};
  for (const message of messages.slice(lastUser + 1)) if (message.role === "tool") (got[message.name] ??= []).push(readResult(message.content));
  if (offered.has("website_sweep_releases")) return bugDesk(said, got, offered);
  if (offered.has("website_read_release_notes")) return notesReader(said, got);
  const partner = [...offered].find((name) => /(?:^|_)first_bad_release$/.test(name));
  if (partner) return got[partner] ? say(`First Bad Release says: ${textOf(got[partner][0])}`) : call(partner, { request: said });
  return say("I am a script that only knows the bug desk.");
}

/** What a tool gave: the site's result when an action ran, else the text as it is. */
function readResult(content) {
  try {
    const receipt = JSON.parse(content);
    return receipt.status === "succeeded" ? receipt.result : receipt.status ? { ok: false, reason: receipt.message ?? receipt.status } : receipt;
  } catch {
    return { ok: false, reason: content, text: content };
  }
}

const textOf = (result) => (typeof result === "string" ? result : result.text ?? result.reason ?? JSON.stringify(result));

function bugDesk(said, got, offered) {
  const [lab] = got.website_get_lab ?? [];
  if (/\bpublish\b/i.test(said)) return say("I cannot publish or change a package. I can find the release that broke it, and its maintainers publish the fix.");
  const speaksOfPage = /\b(?:page|example|issue|card)\b/i.test(said) && offered.has("website_get_lab");
  if (speaksOfPage && !lab) return call("website_get_lab");

  if (/\bissue\b/i.test(said) && lab) {
    const [issue] = got.website_open_issue ?? [];
    if (!issue) return call("website_open_issue", { package: lab.lastSweep?.package ?? lab.package, title: lab.title });
    return say(issue.ok ? `The draft for ${issue.repository} is open in a new tab. ${issue.note}` : `No issue was opened. ${issue.reason}`);
  }

  const wantsCard = /\bcard\b/i.test(said) && offered.has("website_save_card");
  const [card] = got.website_save_card ?? [];
  const aboutCard = card && (card.ok ? `The card is called "${card.title}". ${card.note}` : `There is no card. ${card.reason}`);
  // A card of the last result needs no new sweep.
  if (wantsCard && !/\b(?:example|page)\b/i.test(said)) {
    return aboutCard ? say(aboutCard) : call("website_save_card", { package: lab.lastSweep?.package ?? lab.package, title: lab.title });
  }

  // The bug is an example the visitor names, else the one in the editor when they speak of the page.
  const known = (lab?.examples ?? EXAMPLES).find((example) => said.includes(example.package));
  const bug = known ?? lab;
  if (!bug) return say("Which npm package is it, what did you do, what came out and what should have?");

  if (/\balready (?:decided|ruled)\b/i.test(said) && offered.has("already_decided_already_decided")) {
    const [listed] = got.website_list_releases ?? [];
    if (!listed) return call("website_list_releases", { package: bug.package });
    const [partner] = got.already_decided_already_decided ?? [];
    if (!partner) return call("already_decided_already_decided", { request: `Did ${listed.repository} already decide on this: ${bug.title}?`.slice(0, 139) });
    return say(`Already Decided answered: ${textOf(partner)}`);
  }

  const { package: name, test, expect, title } = bug;
  // What the page holds comes with a test, so there is nothing to look up first.
  if (!lab) {
    const [listed] = got.website_list_releases ?? [];
    if (!listed) return call("website_list_releases", { package: name });
    if (!listed.ok) return say(listed.reason);
    const [tried] = got.website_run_case ?? [];
    if (!tried) return call("website_run_case", { package: name, test, expect });
    if (!tried.ok) return say(tried.reason);
  }
  const [sweep] = got.website_sweep_releases ?? [];
  if (!sweep) return call("website_sweep_releases", { package: name, test, expect, title });
  if (!sweep.ok) return say(sweep.reason);
  if (sweep.stillRunning) return say(sweep.note);
  const named = [sweep.firstBad, sweep.fixedIn].filter(Boolean);
  const notes = got.release_notes_reader?.[0];
  if (named.length && !notes) return call("release_notes_reader", { request: `${name} ${named.join(" and ")}. What do the notes say about this: ${title}` });
  if (wantsCard && !card) return call("website_save_card", { package: name, title });
  // Another site has no page to point at, so its agent gets a link.
  const link = !lab && /^http/.test(sweep.card) ? `Card: ${sweep.card}` : "";
  return say([`**${sweep.verdict}** ${sweep.detail}`, notes && textOf(notes), aboutCard, link].filter(Boolean).join("\n\n"));
}

function notesReader(said, got) {
  const [, name, rest] = /^(\S+) (.+?)\. /.exec(said) ?? [];
  const versions = rest?.match(/\d+\.\d+\.\d+[\w.-]*/g) ?? [];
  if (!name || !versions.length) return say("Give me a package and the versions to read.");
  const read = got.website_read_release_notes ?? [];
  if (!read.length) return { text: "", calls: versions.map((version) => ({ name: "website_read_release_notes", args: { package: name, version } })) };
  // A script cannot weigh what the notes mean, so it only quotes them.
  return say(read.map((notes) => (notes.found ? `The notes for ${notes.version} say: ${notes.text.replace(/\s*\n\s*/g, " ")} (${notes.link})` : notes.reason)).join("\n"));
}

/** Serve the script as an OpenAI compatible API. Gives {url, seen, close}. */
export async function serveModel({ host = "127.0.0.1", port = 0, onRequest = () => {} } = {}) {
  let calls = 0;
  const server = createServer(async (request, response) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Cache-Control": "no-store" };
    const json = (status, body) => response.writeHead(status, { ...headers, "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (request.method === "OPTIONS") {
      response.writeHead(204, headers).end();
      return;
    }
    if (request.method === "GET" && request.url.endsWith("/models")) {
      json(200, { object: "list", data: [{ id: MODEL, object: "model", created: 0, owned_by: "first-bad-release" }] });
      return;
    }
    if (request.method !== "POST" || !request.url.endsWith("/chat/completions")) {
      json(404, { error: { message: "Only /models and /chat/completions are here." } });
      return;
    }
    let body;
    try {
      let text = "";
      for await (const chunk of request) text += chunk;
      body = JSON.parse(text);
    } catch {
      json(400, { error: { message: "The request is not JSON." } });
      return;
    }
    const step = nextStep(body);
    onRequest(body, step);
    const delta = step.calls.length
      ? { role: "assistant", tool_calls: step.calls.map(({ name, args }, index) => ({ index, id: `call_${++calls}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) }
      : { role: "assistant", content: step.text };
    const event = (choice) => `data: ${JSON.stringify({ id: "stand-in", object: "chat.completion.chunk", created: 0, model: MODEL, choices: [{ index: 0, ...choice }] })}\n\n`;
    response.writeHead(200, { ...headers, "Content-Type": "text/event-stream" });
    response.end(`${event({ delta, finish_reason: null })}${event({ delta: {}, finish_reason: step.calls.length ? "tool_calls" : "stop" })}data: [DONE]\n\n`);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, host, resolve));
  return {
    url: `http://${host}:${server.address().port}/v1`,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await serveModel({ port: Number(process.argv[2] ?? 8181) });
  console.log(`The scripted stand-in for a model listens at ${url}

On the page, open AI model settings and fill in:
  API key       anything, such as local
  Advanced settings, Provider URL   ${url}
  Advanced settings, Model          ${MODEL}
Then press Save and start, and ask: Run the escape-string-regexp example and tell me which release broke it.

Press Ctrl and C to stop.`);
}
