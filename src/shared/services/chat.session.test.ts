import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { repos } from "../../repositories/index.js";
import { AppError } from "../errors/app-error.js";
import { assertVisitorId, openThread, sendMessage, startSession } from "./chat.service.js";

interface Thread {
  id: string;
  visitorId: string;
  phone?: string;
  visitorMeta: { name?: string; contact?: string };
  lastMessageAt: string;
}

/** Threads and messages in memory, behind the chat repository's own methods. */
function fakeChat(t: TestContext) {
  const threads = new Map<string, Thread>();
  const messages: { threadId: string; from: string; text: string }[] = [];
  const thread = (visitorId: string) => {
    let found = threads.get(visitorId);
    if (!found) {
      found = { id: `t-${threads.size + 1}`, visitorId, visitorMeta: {}, lastMessageAt: new Date().toISOString() };
      threads.set(visitorId, found);
    }
    return found;
  };
  t.mock.method(repos.chat, "getThread", async (id: string) => threads.get(id) ?? null);
  t.mock.method(repos.chat, "getOrCreateThread", async (id: string) => thread(id));
  t.mock.method(repos.chat, "findLatestByPhone", async (phone: string) => [...threads.values()].find((x) => x.phone === phone) ?? null);
  t.mock.method(repos.chat, "setPhone", async (id: string, phone: string, _country: string | undefined, name?: string) => {
    const found = thread(id);
    found.phone = phone;
    if (name) found.visitorMeta.name = name;
    return found;
  });
  t.mock.method(repos.chat, "setVisitorMeta", async (id: string, meta: { name?: string; contact?: string }) => {
    const found = thread(id);
    Object.assign(found.visitorMeta, meta);
    return found;
  });
  t.mock.method(repos.chat, "listMessages", async (id: string) => messages.filter((m) => m.threadId === id));
  t.mock.method(repos.chat, "addMessage", async (threadId: string, from: string, text: string) => {
    const message = { threadId, from, text };
    messages.push(message);
    return message;
  });
  // The CRM and the alerts are not what is under test.
  t.mock.method(repos.contacts, "findByVisitor", async () => null);
  t.mock.method(repos.notifications, "create", async (n: unknown) => n);
  t.mock.method(repos.crmSettings, "get", async () => ({ telegram: { enabled: false } }));
  return { threads, messages };
}

const VICTIM = "11111111-1111-4111-8111-111111111111";
const ATTACKER = "22222222-2222-4222-8222-222222222222";
const PHONE = "+201012345678";

test("a phone number never opens another browser's conversation", async (t) => {
  const { threads, messages } = fakeChat(t);

  // The customer chats from their own browser.
  const own = await startSession({ visitorId: VICTIM, phone: PHONE, name: "Mona" });
  assert.equal(own.thread.visitorId, VICTIM);
  await sendMessage(VICTIM, "visitor", "My budget is 40,000 and here is my address…");
  await sendMessage(VICTIM, "agent", "Thanks Mona, we will call you at 5.");

  // Someone else types the same number from a different browser.
  const other = await startSession({ visitorId: ATTACKER, phone: "010 1234 5678", country: "EG", name: "Not Mona" });
  assert.equal(other.thread.visitorId, ATTACKER, "they stay in their own thread");
  assert.notEqual(other.thread.visitorId, VICTIM);
  assert.deepEqual(other.messages, [], "none of the customer's messages come back");
  assert.equal(other.resumed, false, "and nothing confirms the number has chatted before");
  assert.equal(JSON.stringify(other).includes("40,000"), false);

  // The customer's thread is untouched: same name, same messages, not merged or renamed.
  assert.equal(threads.get(VICTIM)!.visitorMeta.name, "Mona");
  assert.equal(messages.filter((m) => m.threadId === VICTIM).length, 2);
  assert.equal(threads.size, 2);

  // The customer's own browser still continues its own conversation.
  const back = await startSession({ visitorId: VICTIM, phone: PHONE });
  assert.equal(back.resumed, true);
  assert.equal(back.messages.length, 2);
});

test("a second person on a shared browser gets a fresh thread, not the first person's", async (t) => {
  fakeChat(t);
  await startSession({ visitorId: VICTIM, phone: PHONE });
  await sendMessage(VICTIM, "visitor", "private");
  const second = await startSession({ visitorId: VICTIM, phone: "+971501234567" });
  assert.notEqual(second.thread.visitorId, VICTIM);
  assert.deepEqual(second.messages, []);
  assert.equal(second.resumed, false);
});

test("visitor ids must look like what a browser makes", () => {
  for (const ok of [VICTIM, "v-lq2x9k-8f3k2j9d0a", "visitor-smoke-1"]) assert.equal(assertVisitorId(ok), ok);
  for (const bad of [undefined, null, "", "short", "a".repeat(101), "../../x", "has space in it", { $ne: "" }, ["x"], 12345678, "thread:admins"]) {
    assert.throws(() => assertVisitorId(bad), AppError);
  }
});

test("chat text and names are capped", async (t) => {
  const { threads } = fakeChat(t);
  await startSession({ visitorId: VICTIM, phone: PHONE });
  await assert.rejects(sendMessage(VICTIM, "visitor", "x".repeat(2001)), /too long/);
  await assert.rejects(sendMessage(VICTIM, "visitor", { $ne: "" }), /Message text is required/);
  await assert.rejects(sendMessage(VICTIM, "visitor", "   "), /Message text is required/);
  await sendMessage(VICTIM, "visitor", "x".repeat(2000));
  await sendMessage(VICTIM, "agent", "y".repeat(5000));

  await openThread(VICTIM, { name: "n".repeat(500), contact: "c".repeat(500) });
  assert.equal(threads.get(VICTIM)!.visitorMeta.name!.length, 80);
  assert.equal(threads.get(VICTIM)!.visitorMeta.contact!.length, 120);
  await openThread(VICTIM, { name: { $gt: "" }, contact: 42 });
  assert.equal(threads.get(VICTIM)!.visitorMeta.name!.length, 80, "non-text is ignored, not stored");
  assert.throws(() => openThread("nope"), AppError);
});
