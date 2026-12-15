export const MAX_CHAT_MESSAGE_LENGTH = 2000;
export const MAX_CHAT_EXCERPT_LENGTH = 160;
export const CHAT_POLL_INTERVAL_MS = 5000;

export function buildCommentExcerpt(comment) {
  if (!comment) return "";
  const raw =
    comment.body?.trim() ||
    comment.anchor?.quote?.exact?.trim() ||
    comment.rewrite?.suggested?.trim() ||
    `Comment on page ${comment.pageNumber || 1}`;
  const collapsed = String(raw).replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_CHAT_EXCERPT_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_CHAT_EXCERPT_LENGTH - 1)}…`;
}

export function formatChatTimestamp(isoString, now = new Date()) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function mergeChatMessages(existing, incoming) {
  const byId = new Map();
  for (const msg of existing || []) {
    if (msg?.id) byId.set(msg.id, msg);
  }
  for (const msg of incoming || []) {
    if (msg?.id) byId.set(msg.id, msg);
  }
  return Array.from(byId.values()).sort((a, b) => {
    const tA = new Date(a.createdAt || 0).getTime();
    const tB = new Date(b.createdAt || 0).getTime();
    if (tA !== tB) return tA - tB;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function canDeleteChatMessage(message, identity) {
  if (!message || !identity?.id) return false;
  if (message.authorId === identity.id) return true;
  return Array.isArray(identity.roles) && identity.roles.includes("staff");
}
