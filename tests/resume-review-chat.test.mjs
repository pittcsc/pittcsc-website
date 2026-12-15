import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CHAT_EXCERPT_LENGTH,
  buildCommentExcerpt,
  canDeleteChatMessage,
  formatChatTimestamp,
  mergeChatMessages,
} from "../src/lib/resume-review/chat.mjs";

test("buildCommentExcerpt trims and caps long comment text", () => {
  const short = buildCommentExcerpt({ body: "  Quantify the API speedup.  " });
  assert.equal(short, "Quantify the API speedup.");

  const longBody = "a".repeat(MAX_CHAT_EXCERPT_LENGTH + 40);
  const capped = buildCommentExcerpt({ body: longBody });
  assert.equal(capped.length, MAX_CHAT_EXCERPT_LENGTH);
  assert.ok(capped.endsWith("…"));

  const fallback = buildCommentExcerpt({ pageNumber: 2 });
  assert.equal(fallback, "Comment on page 2");
});

test("mergeChatMessages deduplicates by id and sorts chronologically", () => {
  const merged = mergeChatMessages(
    [
      { id: "m2", body: "Second", createdAt: "2026-12-14T15:02:00Z" },
      { id: "m1", body: "First", createdAt: "2026-12-14T15:01:00Z" },
    ],
    [
      { id: "m2", body: "Second", createdAt: "2026-12-14T15:02:00Z" },
      { id: "m3", body: "Third", createdAt: "2026-12-14T15:03:00Z" },
    ],
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ["m1", "m2", "m3"],
  );
});

test("canDeleteChatMessage allows only author and staff", () => {
  const msg = { id: "m1", authorId: "user-1" };
  assert.equal(
    canDeleteChatMessage(msg, { id: "user-1", roles: ["member"] }),
    true,
  );
  assert.equal(
    canDeleteChatMessage(msg, { id: "user-2", roles: ["member"] }),
    false,
  );
  assert.equal(
    canDeleteChatMessage(msg, { id: "user-3", roles: ["member", "staff"] }),
    true,
  );
  assert.equal(canDeleteChatMessage(msg, null), false);
});

test("formatChatTimestamp handles valid and invalid dates", () => {
  assert.equal(formatChatTimestamp(""), "");
  assert.equal(formatChatTimestamp("not-a-date"), "");
  const formatted = formatChatTimestamp(
    "2026-12-14T15:30:00Z",
    new Date("2026-12-14T18:00:00Z"),
  );
  assert.ok(formatted.length > 0);
});
