import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as notificationService from "../services/notificationService.js";

export const getMyNotifications = asyncHandler(async (req, res) => {
  const result = await notificationService.getNotifications(req.user.userId, req.query);
  ApiResponse.success(res, result, "Notifications fetched");
});

export const markRead = asyncHandler(async (req, res) => {
  await notificationService.markNotificationRead(req.params.id, req.user.userId);
  ApiResponse.success(res, null, "Notification marked read");
});

export const markAllRead = asyncHandler(async (req, res) => {
  await notificationService.markAllRead(req.user.userId);
  ApiResponse.success(res, null, "All notifications marked read");
});

export const getUnreadCount = asyncHandler(async (req, res) => {
  const count = await notificationService.getUnreadCount(req.user.userId);
  ApiResponse.success(res, { count }, "Unread count fetched");
});
