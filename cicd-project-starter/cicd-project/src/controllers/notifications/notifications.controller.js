const createError = require("http-errors");
const { getViewerId, uuid } = require("../viewer");
const model = require("../../models/notifications/notifications.model");
const events = require("../../services/chat/chat.events");
async function list(req, res) {
  try {
    res.json(await model.list(getViewerId(req)));
  } catch (error) {
    if (error.code === "42P01")
      throw createError(
        503,
        "Apply the notifications database migration to enable notifications.",
      );
    throw error;
  }
}
async function markRead(req, res) {
  const viewerId = getViewerId(req);
  if (!req.is("application/json"))
    throw createError(415, "Send an application/json request.");
  const ids = req.body?.ids;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 100 ||
    ids.some((id) => typeof id !== "string" || !uuid.test(id))
  ) {
    throw createError(400, "Choose 1–100 valid notification IDs.");
  }
  await model.markRead(viewerId, ids);
  events.emit("notifications-read", viewerId);
  res.status(204).end();
}
module.exports = { list, markRead };
