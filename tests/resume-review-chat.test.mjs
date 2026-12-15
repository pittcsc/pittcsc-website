import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CHAT_EXCERPT_LENGTH,
  buildCommentExcerpt,
  canDeleteChatMessage,
  formatChatTimestamp,
  mergeChatMessages,
  splitChatMessages,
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

test("each chat message shows in exactly one place", () => {
  const general = { id: "m1" };
  const reply = { id: "m2", commentId: "c1", commentReviewId: "r1" };
  const second = { id: "m3", commentId: "c1", commentReviewId: "r1" };
  const { threads, general: discussion } = splitChatMessages(
    [general, reply, second],
    { commentIds: ["c1", "c2"], reviewId: "r1", reviewIds: ["r1", "r2"] },
  );
  assert.deepEqual(discussion, [general]);
  assert.deepEqual(threads.get("c1"), [reply, second]);
  assert.equal(threads.has("c2"), false);
});

test("a reply to feedback in a different review waits for that review", () => {
  const elsewhere = { id: "m1", commentId: "c9", commentReviewId: "r2" };
  const { threads, general } = splitChatMessages([elsewhere], {
    commentIds: ["c1"],
    reviewId: "r1",
    reviewIds: ["r1", "r2"],
  });
  assert.equal(threads.size, 0);
  assert.deepEqual(general, []);
});

test("a reply is not lost when its feedback was removed", () => {
  const deletedComment = { id: "m1", commentId: "gone", commentReviewId: "r1" };
  const deletedReview = { id: "m2", commentId: "gone", commentReviewId: null };
  const unknownReview = { id: "m3", commentId: "gone", commentReviewId: "r7" };
  const { general } = splitChatMessages(
    [deletedComment, deletedReview, unknownReview],
    { commentIds: ["c1"], reviewId: "r1", reviewIds: ["r1", "r2"] },
  );
  assert.deepEqual(
    general.map(({ id, orphan }) => [id, orphan]),
    [
      ["m1", true],
      ["m2", true],
      ["m3", true],
    ],
  );
});

test("a quoted comment keeps its replies in any review that shows it", () => {
  const reply = { id: "m1", commentId: "c1", commentReviewId: "r2" };
  const { threads } = splitChatMessages([reply], {
    commentIds: ["c1"],
    reviewId: "r1",
    reviewIds: ["r1", "r2"],
  });
  assert.deepEqual(threads.get("c1"), [reply]);
});

test("no messages and no options give empty results", () => {
  const { threads, general } = splitChatMessages(null);
  assert.equal(threads.size, 0);
  assert.deepEqual(general, []);
});
