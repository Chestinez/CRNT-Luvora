const router = require("express").Router();
const { getViewerId } = require("../../controllers/viewer");
const controller = require("../../controllers/notifications/notifications.controller");
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    getViewerId(req);
    next();
  } catch (error) {
    next(error);
  }
});
router.get("/", controller.list);
router.patch("/read", controller.markRead);
module.exports = router;
