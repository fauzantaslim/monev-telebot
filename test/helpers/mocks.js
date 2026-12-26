/**
 * Centralized mock helpers for the test suite.
 */

export function makeMockResponse({ status = 200, body = {}, headers = {}, setCookies = [] } = {}) {
  const hdrs = new Headers(headers);
  hdrs.getSetCookie = () => setCookies;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: hdrs,
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
    async json() {
      return typeof body === "string" ? JSON.parse(body) : body;
    },
  };
}

export function createMockCtx({ chatId = 1, message = {}, callbackQuery = null } = {}) {
  const replies = [];
  const edited = [];
  const answers = [];
  let deleted = 0;

  return {
    chat: { id: chatId },
    message,
    callbackQuery,
    replies,
    edited,
    answers,
    get deletedCount() {
      return deleted;
    },
    async reply(text, opts) {
      replies.push({ text, opts });
    },
    async editMessageText(text, opts) {
      edited.push({ text, opts });
    },
    async deleteMessage() {
      deleted++;
    },
    async answerCallbackQuery(text) {
      answers.push(text);
    },
  };
}

export function createMockMonev(routesOrFn = {}) {
  return {
    async request(path, opts) {
      if (typeof routesOrFn === "function") {
        return routesOrFn(path, opts);
      }
      if (path in routesOrFn) {
        const entry = routesOrFn[path];
        return typeof entry === "function" ? entry(opts) : entry;
      }
      return { data: [] };
    },
  };
}

export function createMockAi(handlerOrResponses) {
  let calls = 0;
  let lastCapture = null;

  return {
    get calls() {
      return calls;
    },
    get lastCapture() {
      return lastCapture;
    },
    models: {
      async generateContent(params) {
        calls++;
        lastCapture = params;
        if (typeof handlerOrResponses === "function") {
          const out = await handlerOrResponses(params, calls);
          return typeof out === "string" ? { text: out } : out;
        }
        const idx = Math.min(calls - 1, handlerOrResponses.length - 1);
        const item = handlerOrResponses[idx];
        return { text: typeof item === "string" ? item : JSON.stringify(item) };
      },
    },
  };
}

export function makeValidReport(len = 120) {
  return {
    activity_log: "a".repeat(len),
    lesson_learned: "b".repeat(len),
    obstacles: "c".repeat(len),
  };
}
