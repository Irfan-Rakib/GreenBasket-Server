import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import { createNotification } from "./notificationService.js";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

export const createSellerApplication = async (userId, data) => {
  const db = getDB();
  const { businessName, businessDescription, nidOrDocument } = data;
  const userObjectId = toObjectId(userId, "user");

  if (!businessName || !businessDescription) {
    throw Object.assign(new Error("Business name and description are required"), { statusCode: 400 });
  }

  const existing = await db.collection("sellerApplications").findOne({ userId: userObjectId });
  if (existing) throw Object.assign(new Error("Application already exists"), { statusCode: 409 });

  const user = await db.collection("users").findOne({ _id: userObjectId });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  if (user.role === "seller") throw Object.assign(new Error("Already a seller"), { statusCode: 400 });
  if (user.sellerStatus === "approved") {
    throw Object.assign(new Error("Seller account already approved"), { statusCode: 400 });
  }

  const doc = {
    userId: userObjectId,
    businessName: String(businessName).trim(),
    businessDescription: String(businessDescription).trim(),
    nidOrDocument: nidOrDocument || null,
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  try {
    const result = await db.collection("sellerApplications").insertOne(doc);
    return { ...doc, _id: result.insertedId };
  } catch (err) {
    if (err.code === 11000) {
      throw Object.assign(new Error("Application already exists"), { statusCode: 409 });
    }
    throw err;
  }
};

export const getSellerApplications = async (filter = {}, options = {}) => {
  const db = getDB();
  const page = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 20));
  const query = { ...filter };
  if (query.userId && typeof query.userId === "string") query.userId = new ObjectId(query.userId);
  const skip = (page - 1) * limit;
  const pipeline = [
    { $match: query },
    {
      $lookup: {
        from: "users",
        localField: "userId",
        foreignField: "_id",
        as: "user",
        pipeline: [{ $project: { passwordHash: 0 } }],
      },
    },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },
  ];
  const [applications, total] = await Promise.all([
    db.collection("sellerApplications").aggregate(pipeline).toArray(),
    db.collection("sellerApplications").countDocuments(query),
  ]);
  return { applications, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const getApplicationByUserId = async (userId) => {
  const db = getDB();
  return db.collection("sellerApplications").findOne({ userId: toObjectId(userId, "user") });
};

export const reviewApplication = async (appId, status, adminId) => {
  const db = getDB();
  if (!["approved", "rejected"].includes(status)) {
    throw Object.assign(new Error("Invalid application status"), { statusCode: 400 });
  }

  const result = await db.collection("sellerApplications").findOneAndUpdate(
    { _id: toObjectId(appId, "applicationId"), status: "pending" },
    {
      $set: {
        status,
        reviewedBy: new ObjectId(adminId),
        reviewedAt: new Date(),
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after", includeResultMetadata: true }
  );

  if (!result.value) {
    const existing = await db.collection("sellerApplications").findOne({ _id: toObjectId(appId, "applicationId") });
    if (!existing) throw Object.assign(new Error("Application not found"), { statusCode: 404 });
    throw Object.assign(new Error("Application has already been reviewed"), { statusCode: 409 });
  }

  const app = result.value;
  if (status === "approved") {
    await db.collection("users").updateOne(
      { _id: app.userId },
      { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } }
    );
    await createNotification(
      db,
      app.userId,
      "seller_application_approved",
      "Your seller application has been approved. You can now create listings.",
      { applicationId: app._id.toString() }
    );
  } else {
    await db.collection("users").updateOne(
      { _id: app.userId },
      { $set: { role: "user", sellerStatus: "rejected", updatedAt: new Date() } }
    );
    await createNotification(
      db,
      app.userId,
      "seller_application_rejected",
      "Your seller application was rejected. You remain a buyer.",
      { applicationId: app._id.toString() }
    );
  }

  return result.value;
};