import { validateLongText } from "./validation.js";

export const COMMENT_LIMIT = 250;

export function isCommentRemoved(comment) {
  return Boolean(comment?.is_deleted || comment?.deleted_at);
}

export function getCommentCapabilities(comment, readOnly = false) {
  const available = comment?.type === "comment" && !readOnly && !isCommentRemoved(comment);
  return {
    canEdit: available && comment.can_edit === true,
    canDelete: available && comment.can_delete === true,
  };
}

export function validateCommentContent(content) {
  return validateLongText(content, "Comentário", { required: true, maxLength: COMMENT_LIMIT });
}
