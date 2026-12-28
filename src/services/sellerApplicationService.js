import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const createSellerApplication = async (userId, data) => {
  const db = getDB();
  const { businessName, businessDescription, nidOrDocument } = data;

  const existing = await db.collection("sellerApplications").findOne({ userId: userId.toString() });
  if (existing) throw Object.assign(new Error("Application already exists"), { statusCode: 409 });

  const user = await db.collection("users").findOne({ _id: new ObjectId(userId) });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  if (user.role === "seller") throw Object.assign(new Error("Already a seller"), { statusCode: 400 });

  const doc = {
    userId,
    businessName,
    businessDescription,
    nidOrDocument: nidOrDocument || null,
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date(),
  };

  const result = await db.collection("sellerApplications").insertOne(doc);
  return { ...doc, _id: result.insertedId };
};

export const getSellerApplications = async (filter = {}, options = {}) => {
  const db = getDB();
  const { page = 1, limit = 20 } = options;
  const query = { ...filter };
  const skip = (page - 1) * limit;
  const [apps, total] = await Promise.all([
    db.collection("sellerApplications").find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("sellerApplications").countDocuments(query),
  ]);
  return { applications: apps, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const getApplicationByUserId = async (userId) => {
  const db = getDB();
  return db.collection("sellerApplications").findOne({ userId: userId.toString() });
};

export const reviewApplication = async (appId, status, adminId) => {
  const db = getDB();
  const app = await db.collection("sellerApplications").findOne({ _id: new ObjectId(appId) });
  if (!app) throw Object.assign(new Error("Application not found"), { statusCode: 404 });

  const result = await db.collection("sellerApplications").findOneAndUpdate(
    { _id: new ObjectId(appId) },
    {
      $set: {
        status,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    },
    { returnDocument: "after" }
  );

  if (status === "approved") {
    await db.collection("users").findOneAndUpdate(
      { _id: new ObjectId(app.userId) },
      { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } }
    );
  } else if (status === "rejected") {
    await db.collection("users").findOneAndUpdate(
      { _id: new ObjectId(app.userId) },
      { $set: { sellerStatus: "rejected", updatedAt: new Date() } }
    );
  }

  return result.value;
};
