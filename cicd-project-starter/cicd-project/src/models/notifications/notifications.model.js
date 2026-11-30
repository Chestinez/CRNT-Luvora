const withViewer = require('../../db/with-viewer');
async function list(viewerId) {
  return withViewer(viewerId, async (db) => {
    const { rows } = await db.query(
      `SELECT n.id, n.kind, n.entity_id, n.created_at, n.read_at,
        CASE WHEN m.deleted_at IS NULL THEN left(m.body, 160)
             ELSE 'Message deleted' END AS message_preview,
        CASE WHEN m.id IS NOT NULL THEN public.connection_member_name(m.sender_id)
             ELSE NULL END AS sender_name
      FROM public.notifications n
      LEFT JOIN public.messages m ON n.kind = 'message'
        AND n.event_key = 'message:' || m.id::text AND m.conversation_id = n.entity_id
      WHERE n.user_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 100`,
      [viewerId],
    );
    const {
      rows: [counts],
    } = await db.query(
      `SELECT count(*)::int AS unread
      FROM public.notifications WHERE user_id = $1 AND read_at IS NULL`,
      [viewerId],
    );
    return { notifications: rows, unread: counts.unread };
  });
}
async function markRead(viewerId, ids) {
  return withViewer(viewerId, (db) =>
    db.query(
      `UPDATE public.notifications SET read_at = now()
    WHERE user_id = $1 AND id = ANY($2::uuid[]) AND read_at IS NULL`,
      [viewerId, ids],
    ),
  );
}
module.exports = { list, markRead };
