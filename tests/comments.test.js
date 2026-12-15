import assert from "node:assert/strict";
import test from "node:test";
import { COMMENT_LIMIT, getCommentCapabilities, isCommentRemoved, validateCommentContent } from "../src/utils/comments.js";

test("comment actions require explicit capabilities from the API", () => {
  const item = { type: "comment", can_edit: true, can_delete: true };
  assert.deepEqual(getCommentCapabilities(item), { canEdit: true, canDelete: true });
  assert.deepEqual(getCommentCapabilities({ type: "comment", author: { id: 1 } }), { canEdit: false, canDelete: false });
  assert.deepEqual(getCommentCapabilities({ ...item, can_edit: "true", can_delete: 1 }), { canEdit: false, canDelete: false });
});

test("moderation can allow deletion without allowing editing", () => {
  assert.deepEqual(getCommentCapabilities({ type: "comment", can_edit: false, can_delete: true }), { canEdit: false, canDelete: true });
});

test("archived comments and system events never expose comment actions", () => {
  const item = { type: "comment", can_edit: true, can_delete: true };
  for (const value of [{ ...item, is_deleted: true }, { ...item, deleted_at: "2026-12-15T12:00:00Z" }, { ...item, type: "event" }, null]) {
    assert.deepEqual(getCommentCapabilities(value), { canEdit: false, canDelete: false });
  }
  assert.deepEqual(getCommentCapabilities(item, true), { canEdit: false, canDelete: false });
  assert.equal(isCommentRemoved({ deleted_at: "2026-12-15T12:00:00Z" }), true);
  assert.equal(isCommentRemoved(null), false);
});

test("creation and editing share comment limits and normalization", () => {
  assert.equal(COMMENT_LIMIT, 250);
  assert.equal(validateCommentContent("  Atualização:\r\nImpressora reiniciada.  "), "Atualização:\nImpressora reiniciada.");
  assert.equal(validateCommentContent("a".repeat(COMMENT_LIMIT)).length, COMMENT_LIMIT);
  for (const content of ["", " \n\t ", "a".repeat(COMMENT_LIMIT + 1), "<script>alert(1)</script>"]) assert.throws(() => validateCommentContent(content));
});
