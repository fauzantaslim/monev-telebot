import assert from "node:assert/strict";
import test from "node:test";
import { runReminderJob } from "../api/reminder.js";
import { MonevAuthExpiredError } from "../src/monev/client.js";
import { createMemoryStore } from "../src/store/redis.js";
import { createMockMonev } from "./helpers/mocks.js";

function createMockBotApi() {
  const sentMessages = [];
  return {
    sentMessages,
    async sendMessage(chatId, text, options) {
      sentMessages.push({ chatId, text, options });
    },
  };
}

const baseConfig = { telegram: { botToken: "t", allowedChatId: 12345 } };

test("runReminderJob enforces idempotency and sends reminder only on working day without attendance", async () => {
  const store = createMemoryStore();
  const mockBotApi = createMockBotApi();
  const mockMonev = createMockMonev({
    "/users/me/home": {
      data: {
        date: "2026-12-28",
        active_internship: true,
        is_holiday: false,
        is_scheduled_off_day: false,
        has_attendance: false,
      },
    },
  });

  const first = await runReminderJob({
    executionId: "exec-1",
    config: baseConfig,
    store,
    monev: mockMonev,
    botApi: mockBotApi,
  });
  assert.equal(first.status, "sent_reminder");
  assert.equal(mockBotApi.sentMessages.length, 1);

  const duplicate = await runReminderJob({
    executionId: "exec-1",
    config: baseConfig,
    store,
    monev: mockMonev,
    botApi: mockBotApi,
  });
  assert.equal(duplicate.status, "skipped_duplicate");
  assert.equal(mockBotApi.sentMessages.length, 1);
});

test("runReminderJob alerts user when Monev auth expires", async () => {
  const store = createMemoryStore();
  const mockBotApi = createMockBotApi();
  const mockMonev = createMockMonev(() => {
    throw new MonevAuthExpiredError();
  });

  const res = await runReminderJob({
    executionId: "exec-expired",
    config: baseConfig,
    store,
    monev: mockMonev,
    botApi: mockBotApi,
  });

  assert.equal(res.status, "sent_auth_expired");
  assert.equal(mockBotApi.sentMessages.length, 1);
  assert.match(mockBotApi.sentMessages[0].text, /Sesi Monev Berakhir/);
});

test("runReminderJob skips scheduled off day regardless of weekday (follows position off_days)", async () => {
  const store = createMemoryStore();
  const mockBotApi = createMockBotApi();
  const mockMonev = createMockMonev({
    "/users/me/home": {
      data: {
        date: "2026-12-31",
        active_internship: true,
        is_holiday: false,
        is_scheduled_off_day: true,
        has_attendance: false,
      },
    },
  });

  const res = await runReminderJob({
    executionId: "exec-offday",
    config: baseConfig,
    store,
    monev: mockMonev,
    botApi: mockBotApi,
  });

  assert.equal(res.status, "skipped");
  assert.equal(res.reason, "OFF_DAY");
  assert.equal(mockBotApi.sentMessages.length, 0);
});
