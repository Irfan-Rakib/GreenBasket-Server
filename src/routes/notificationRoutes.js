import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as notificationController from "../controllers/notificationController.js";

const router = express.Router();

router.get("/", authenticate, notificationController.getMyNotifications);
router.patch("/:id/read", authenticate, notificationController.markRead);
router.patch("/read-all", authenticate, notificationController.markAllRead);
router.get("/unread-count", authenticate, notificationController.getUnreadCount);

export default router;
