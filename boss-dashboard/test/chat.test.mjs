import test from "node:test";
import assert from "node:assert/strict";
import { answerFromTasks, normalizeChatText, sanitizeChatCitations } from "../chat.mjs";

const env = {
  OLLAMA_BASE_URL: "https://ollama.example.test/v1",
  OLLAMA_API_KEY: "test-key",
  DASHBOARD_CHAT_MODEL: "test-model",
};

test("normalizes user-entered Unicode and multiline chat without rewriting its phrasing", () => {
  assert.equal(normalizeChatText("\uFEFFПривет\r\n  статус?\u0000 "), "Привет\n  статус?");
});

test("removes unsupported source tabs and validates row citations against supplied records", () => {
  const answer = sanitizeChatCitations(
    "Counts tab says 4 blocked. Task Ledger row 73 is blocked; Task Ledger row 65 is also blocked. [ProgressCounts tab]",
    [{ source: { tab: "Task Ledger", row: 73 } }],
  );
  assert.equal(answer, " says 4 blocked. Task Ledger row 73 is blocked; source row unavailable is also blocked.");
});

test("asks the model to interpret multilingual free-form chat with selected task scope and recent context", async () => {
  let request;
  const response = await answerFromTasks(
    "По-человечески объясни, что сейчас тормозит работу?\nМожно кратко.",
    "client-manager",
    [
      { employeeId: "client-manager", taskId: "t1", rowNumber: 17, title: "Review inquiry", status: "Blocked", blockerReason: "Waiting for scope" },
      { employeeId: "technical-controls-analyst", taskId: "t2", title: "Other employee task", status: "Completed" },
    ],
    [{ speaker: "Boss", message: "Any updates?" }, { speaker: "client-manager", message: "No update recorded." }],
    {
      env,
      fetchImpl: async (url, options) => {
        request = { url: String(url), options, body: JSON.parse(options.body) };
        return new Response(JSON.stringify({ choices: [{ message: { content: "Работа ждёт уточнения объёма: Review inquiry." } }] }), { status: 200 });
      },
    },
  );

  assert.equal(response, "Работа ждёт уточнения объёма: Review inquiry.");
  assert.equal(request.url, "https://ollama.example.test/v1/chat/completions");
  assert.equal(request.body.model, "test-model");
  assert.equal(request.body.messages.at(-1).content, "По-человечески объясни, что сейчас тормозит работу?\nМожно кратко.");
  assert.match(request.body.messages[0].content, /meaning from context and phrasing rather than matching English keywords/);
  assert.match(request.body.messages[0].content, /normally under 120 words/);
  assert.match(request.body.messages[0].content, /Never invent run counts, tab names, source rows, or citations/);
  assert.match(request.body.messages[0].content, /"source":\{"tab":"Task Ledger","row":17\}/);
  assert.match(request.body.messages[0].content, /"Blocked":1/);
  assert.match(request.body.messages[0].content, /no tools/);
  assert.doesNotMatch(request.body.messages[0].content, /Other employee task/);
  assert.deepEqual(request.body.messages.slice(1, -1).map((message) => message.role), ["user", "assistant"]);
});

test("rejects missing provider configuration and non-HTTPS endpoints", async () => {
  await assert.rejects(answerFromTasks("hi", "", [], [], { env: {}, fetchImpl: async () => assert.fail("must not fetch") }), /not configured/);
  await assert.rejects(answerFromTasks("hi", "", [], [], {
    env: { ...env, OLLAMA_BASE_URL: "http://ollama.example.test/v1" },
    fetchImpl: async () => assert.fail("must not fetch"),
  }), /must be HTTPS/);
});

test("does not turn provider failures into a keyword-rule answer", async () => {
  await assert.rejects(answerFromTasks("¿Qué está bloqueado?", "", [], [], {
    env,
    fetchImpl: async () => new Response("", { status: 502 }),
  }), /HTTP 502/);
});
