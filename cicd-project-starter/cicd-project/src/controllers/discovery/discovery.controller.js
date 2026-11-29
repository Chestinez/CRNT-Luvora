const createError = require('http-errors');
const { getViewerId, uuid } = require('../viewer');
const discovery = require('../../services/discovery/discovery.service');
const { containsBlockedSearchTerm } = require('../../services/discovery/search-terms');

async function listProfiles(req, res) {
  res.json(await discovery.listProfiles(getViewerId(req)));
}

async function getPrimaryPhoto(req, res) {
  const photo = await discovery.getPrimaryPhoto(getViewerId(req), requireId(req.params.profileId));
  const body = Buffer.from(await photo.arrayBuffer());
  res.set({
    'Content-Type': photo.type,
    'Content-Length': body.length,
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function listCompatibleProfiles(req, res) {
  const viewerId = getViewerId(req);
  const { snapshot, after, order, minScore, sharedOnly, minAge, maxAge, mode } = req.query;
  if (mode !== undefined && mode !== 'compatibility' && mode !== 'for-you') {
    throw createError(400, 'Choose a valid profile ranking mode.');
  }
  if (snapshot === undefined && after === undefined) {
    res.json(
      await discovery.listCompatibleProfiles(viewerId, null, 0, {
        order,
        minScore,
        sharedOnly,
        minAge,
        maxAge,
        mode,
      }),
    );
    return;
  }
  if (typeof after !== 'string' || !/^[1-9]\d{0,9}$/.test(after) || Number(after) > 2147483647) {
    throw createError(400, 'Choose a valid Compatibility page.');
  }
  res.json(
    await discovery.listCompatibleProfiles(viewerId, requireId(snapshot), Number(after), { mode }),
  );
}

async function manageProfileLearning(req, res) {
  const viewerId = getViewerId(req);
  const reset = req.method === 'DELETE';
  let enabled = null;
  if (req.method !== 'GET') requireJson(req);
  if (req.method === 'PUT') {
    enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean')
      throw createError(400, 'Choose whether to personalize For You.');
  }
  res.json(await discovery.manageProfileLearning(viewerId, enabled, reset));
}

async function changeInterestFeedback(req, res) {
  const viewerId = getViewerId(req);
  const targetId = requireId(req.params.profileId);
  requireJson(req);
  const slug = req.body?.interest;
  if (typeof slug !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(slug)) {
    throw createError(400, 'Choose an interest from the profile.');
  }
  await discovery.changeInterestFeedback(viewerId, targetId, slug, req.method === 'PUT');
  res.status(204).end();
}

async function recordRecommendationView(req, res) {
  const viewerId = getViewerId(req);
  requireJson(req);
  const deckId = requireId(req.body?.deckId);
  const targetId = requireId(req.body?.targetId);
  await discovery.recordRecommendationView(viewerId, deckId, targetId);
  res.status(204).end();
}

async function listSavedProfiles(req, res) {
  res.json(await discovery.listActionProfiles(getViewerId(req), 'saved'));
}

async function searchProfiles(req, res) {
  const viewerId = getViewerId(req);
  requireJson(req);
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!/[\p{L}\p{N}]/u.test(query) || query.length > 300) {
    throw createError(400, 'Enter an interest or description of up to 300 characters.');
  }
  if (containsBlockedSearchTerm(query)) {
    res.status(400).json({
      code: 'blocked_search_term',
      error: 'Use a different word or describe the interests you’re looking for.',
    });
    return;
  }
  res.json(await discovery.searchProfiles(viewerId, query));
}

async function profileCompatibility(req, res) {
  res.json(await discovery.profileCompatibility(getViewerId(req), requireId(req.params.profileId)));
}

async function listHiddenProfiles(req, res) {
  res.json(await discovery.listActionProfiles(getViewerId(req), 'hidden'));
}

async function listCoupleStories(req, res) {
  res.json(await discovery.listCoupleStories(getViewerId(req)));
}

function requireJson(req) {
  if (!req.is('application/json')) throw createError(415, 'Send an application/json request.');
}

function requireId(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw createError(400, 'Choose a valid ID.');
  return id.toLowerCase();
}

async function listConnections(req, res) {
  res.json(await discovery.listConnections(getViewerId(req)));
}

async function sendConnectionRequest(req, res) {
  const viewerId = getViewerId(req);
  requireJson(req);
  const targetId = requireId(req.body?.targetId);
  const deckId = req.body?.deckId === undefined ? null : requireId(req.body.deckId);
  res.json(await discovery.sendConnectionRequest(viewerId, targetId, deckId));
}

async function respondToConnectionRequest(req, res) {
  const viewerId = getViewerId(req);
  requireJson(req);
  const requestId = requireId(req.params.requestId);
  const actions = { accept: 'accepted', decline: 'rejected', withdraw: 'cancelled' };
  const { action } = req.params;
  if (!Object.hasOwn(actions, action)) throw createError(400, 'Choose a valid invitation action.');
  await discovery.respondToConnectionRequest(viewerId, requestId, actions[action]);
  res.status(204).end();
}

async function endConnection(req, res) {
  const viewerId = getViewerId(req);
  requireJson(req);
  await discovery.endConnection(
    viewerId,
    requireId(req.params.connectionId),
    requireId(req.body?.requestId),
  );
  res.status(204).end();
}

async function changeProfileAction(req, res) {
  const viewerId = getViewerId(req);
  const { profileId, action } = req.params;
  if (!uuid.test(profileId) || !['saved', 'hidden'].includes(action)) {
    throw createError(400, 'Choose a valid profile and action.');
  }
  if (viewerId.toLowerCase() === profileId.toLowerCase()) {
    throw createError(400, 'You cannot save or hide your own profile.');
  }
  // Requiring JSON keeps these mutations out of cross-origin HTML form submissions.
  requireJson(req);

  if (req.method === 'PUT') {
    await discovery.addProfileAction(viewerId, profileId, action);
  } else {
    await discovery.removeProfileAction(viewerId, profileId, action);
  }
  res.status(204).end();
}

module.exports = {
  listProfiles,
  getPrimaryPhoto,
  listCompatibleProfiles,
  manageProfileLearning,
  changeInterestFeedback,
  recordRecommendationView,
  searchProfiles,
  profileCompatibility,
  listSavedProfiles,
  listHiddenProfiles,
  listCoupleStories,
  changeProfileAction,
  listConnections,
  sendConnectionRequest,
  respondToConnectionRequest,
  endConnection,
};
