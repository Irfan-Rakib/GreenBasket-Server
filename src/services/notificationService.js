import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const createNotification = async (db, userId, type, message, data = {}) => {
  const doc = {
    userId: userId.toString(),
    type,
    message,
    data,
    read: false,
    createdAt: new Date(),
  };
  await db.collection("notifications").insertOne(doc);
  return doc;
};

export const getNotifications = async (userId, options = {}) => {
  const db = getDB();
  const { page = 1, limit = 20 } = options;
  const skip = (page - 1) * limit;
  const [notifications, total] = await Promise.all([
    db.collection("notifications").find({ userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("notifications").countDocuments({ userId }),
  ]);
  return { notifications, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const markNotificationRead = async (notificationId, userId) => {
  const db = getDB();
  await db.collection("notifications").updateOne(
    { _id: new ObjectId(notificationId), userId },
    { $set: { read: true } }
  );
  return { updated: true };
};

export const markAllRead = async (userId) => {
  const db = getDB();
  await db.collection("notifications").updateMany({ userId, read: false }, { $set: { read: true } });
  return { updated: true };
};

export const getUnreadCount = async (userId) => {
  const db = getDB();
  return db.collection("notifications").countDocuments({ userId, read: false });
};
