import { getDB } from "../config/db.js";
import { resolveProfileImage } from "./imageService.js";
import { ObjectId } from "mongodb";

const PUBLIC_USER = {
  name: 1,
  email: 1,
  profileImage: 1,
  phone: 1,
  address: 1,
  role: 1,
  sellerStatus: 1,
  storeId: 1,
  businessName: 1,
  businessDescription: 1,
  isBanned: 1,
  createdAt: 1,
  updatedAt: 1,
};

const toObjectId = (id) => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error("Invalid user id"), { statusCode: 400 });
  }
  return new ObjectId(id);
};

export const getUserById = async (userId) => {
  const db = getDB();
  const user = await db
    .collection("users")
    .findOne({ _id: toObjectId(userId) }, { projection: { passwordHash: 0, tokenVersion: 0 } });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

export const updateProfile = async (userId, updates) => {
  const db = getDB();
  const allowed = ["name", "profileImage", "phone", "address", "businessName", "businessDescription"];
  const set = {};
  for (const key of allowed) {
    if (key === "profileImage" && updates[key] !== undefined) {
      set[key] = await resolveProfileImage(updates[key]);
    } else if (updates[key] !== undefined) {
      set[key] = updates[key];
    }
  }
  if (Object.keys(set).length === 0) {
    throw Object.assign(new Error("No valid profile fields provided"), { statusCode: 400 });
  }
  set.updatedAt = new Date();

  const result = await db.collection("users").findOneAndUpdate(
    { _id: toObjectId(userId) },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true, projection: { passwordHash: 0, tokenVersion: 0 } }
  );
  if (!result.value) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return result.value;
};

export const getAllUsers = async (filter = {}, options = {}) => {
  const db = getDB();
  const page = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 20));
  const query = { ...filter };

  if (options.search) {
    const escaped = options.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.$or = [
      { name: { $regex: escaped, $options: "i" } },
      { email: { $regex: escaped, $options: "i" } },
    ];
  }
  if (options.role) query.role = options.role;
  if (options.sellerStatus) query.sellerStatus = options.sellerStatus;
  if (options.isBanned !== undefined) query.isBanned = options.isBanned === true || options.isBanned === "true";

  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    db.collection("users").find(query, { projection: { passwordHash: 0, tokenVersion: 0 } }).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("users").countDocuments(query),
  ]);

  return { users, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const banUser = async (userId, isBanned) => {
  const db = getDB();
  const result = await db.collection("users").findOneAndUpdate(
    { _id: toObjectId(userId) },
    { $set: { isBanned: Boolean(isBanned), updatedAt: new Date() } },
    { returnDocument: "after", includeResultMetadata: true, projection: { passwordHash: 0, tokenVersion: 0 } }
  );
  if (!result.value) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return result.value;
};

export const promoteToSeller = async (userId) => {
  const db = getDB();
  const result = await db.collection("users").findOneAndUpdate(
    { _id: toObjectId(userId) },
    { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } },
    { returnDocument: "after", includeResultMetadata: true, projection: { passwordHash: 0, tokenVersion: 0 } }
  );
  if (!result.value) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return result.value;
};

export const getSellerApplicationStats = async () => {
  const db = getDB();
  const [pending, approved, rejected] = await Promise.all([
    db.collection("sellerApplications").countDocuments({ status: "pending" }),
    db.collection("sellerApplications").countDocuments({ status: "approved" }),
    db.collection("sellerApplications").countDocuments({ status: "rejected" }),
  ]);
  return { pending, approved, rejected };
};