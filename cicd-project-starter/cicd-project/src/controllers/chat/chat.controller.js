const createError = require("http-errors");
const { getViewerId, uuid } = require("../viewer");
const model = require("../../models/chat/chat.model");
const events = require("../../services/chat/chat.events");
function requireId(id) {
  if (typeof id !== "string" || !uuid.test(id))
    throw createError(400, "Invalid conversation ID.");
  return id;
}
async function sendMessage(viewerId, conversationId, payload) {
  const message = await model.send(
    viewerId,
    requireId(conversationId),
    payload,
  );
  events.emit("changed");
  return message;
}
async function list(req, res) {
  const viewerId = getViewerId(req);
  res.json({ viewer_id: viewerId, conversations: await model.list(viewerId) });
}
async function history(req, res) {
  res.json(
    await model.history(
      getViewerId(req),
      requireId(req.params.id),
      req.query.before,
    ),
  );
}
async function markRead(req, res) {
  const viewerId = getViewerId(req);
  const conversationId = requireId(req.params.id);
  if (!req.is("application/json"))
    throw createError(415, "Send an application/json request.");
  const throughId = req.body?.through_id;
  if (typeof throughId !== "string" || !uuid.test(throughId))
    throw createError(400, "Invalid last-read message ID.");
  const { changed, senderId } = await model.markRead(viewerId, conversationId, throughId);
  if (changed) events.emit("notifications-read", viewerId);
  if (senderId) events.emit("chat-seen", senderId);
  res.json({ changed });
}
async function send(req, res) {
  res
    .status(201)
    .json(await sendMessage(getViewerId(req), req.params.id, req.body));
}
async function photo(req, res) {
  const viewerId = getViewerId(req);
  const id = requireId(req.params.id);
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw createError(404, "Profile photo unavailable.");
  }
  const path = await model.photo(viewerId, id);
  if (!path) throw createError(404, "Profile photo unavailable.");
  const image = await require("../../services/chat/chat.photos").downloadPhoto(
    path,
  );
  res
    .set("X-Content-Type-Options", "nosniff")
    .type(image.type)
    .send(image.body);
}
module.exports = { list, history, markRead, send, sendMessage, photo };
