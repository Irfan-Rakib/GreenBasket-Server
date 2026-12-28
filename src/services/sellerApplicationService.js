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
  const userObjectId = toObjectId(userId, "user");
  const businessName = String(data?.businessName || "").trim();
  const businessDescription = String(data?.businessDescription || "").trim();
  const nidOrDocument = data?.nidOrDocument || null;

  if (!businessName || !businessDescription) {
    throw Object.assign(new Error("Business name and description are required"), { statusCode: 400 });
  }
  if (businessName.length > 160) {
    throw Object.assign(new Error("Business name must be 160 characters or fewer"), { statusCode: 400 });
  }
  if (businessDescription.length > 2000) {
    throw Object.assign(new Error("Business description must be 2,000 characters or fewer"), { statusCode: 400 });
  }

  const user = await db.collection("users").findOne({ _id: userObjectId });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  if (user.isBanned) throw Object.assign(new Error("Banned accounts cannot apply"), { statusCode: 403 });
  if (user.role === "admin" || (user.role === "seller" && user.sellerStatus !== "pending")) {
    throw Object.assign(new Error("This account is not eligible to apply as a store manager"), { statusCode: 400 });
  }
  if (user.sellerStatus === "approved") {
    throw Object.assign(new Error("Seller account already approved"), { statusCode: 400 });
  }

  const applications = db.collection("sellerApplications");
  const existing = await applications.findOne({ userId: userObjectId });
  if (existing && existing.status !== "rejected") {
    throw Object.assign(new Error("Application already exists"), { statusCode: 409 });
  }

  const now = new Date();
  const applicationFields = {
    businessName: String(businessName).trim(),
    businessDescription: String(businessDescription).trim(),
    nidOrDocument,
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  let application;
  if (existing) {
    const result = await applications.findOneAndUpdate(
      { _id: existing._id, status: "rejected" },
      { $set: applicationFields },
      { returnDocument: "after", includeResultMetadata: true }
    );
    if (!result.value) {
      throw Object.assign(new Error("Application status changed. Refresh and try again."), { statusCode: 409 });
    }
    application = result.value;
  } else {
    const doc = {
      ...applicationFields,
      userId: userObjectId,
      createdAt: now,
    };
    try {
      const result = await applications.insertOne(doc);
      application = { ...doc, _id: result.insertedId };
    } catch (err) {
      if (err.code === 11000) {
        throw Object.assign(new Error("Application already exists"), { statusCode: 409 });
      }
      throw err;
    }
  }

  const userUpdate = await db.collection("users").updateOne(
    { _id: userObjectId, isBanned: { $ne: true } },
    { $set: { role: "user", sellerStatus: "pending", updatedAt: now } }
  );
  if (userUpdate.matchedCount !== 1) {
    if (existing) {
      await applications.updateOne(
        { _id: existing._id, status: "pending" },
        { $set: {
          businessName: existing.businessName,
          businessDescription: existing.businessDescription,
          nidOrDocument: existing.nidOrDocument || null,
          status: "rejected",
          reviewedBy: existing.reviewedBy || null,
          reviewedAt: existing.reviewedAt || null,
          createdAt: existing.createdAt,
          updatedAt: existing.updatedAt,
        } }
      );
    } else {
      await applications.deleteOne({ _id: application._id, status: "pending" });
    }
    throw Object.assign(new Error("User not found or no longer eligible to apply"), { statusCode: 409 });
  }

  return application;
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
        pipeline: [{ $project: { passwordHash: 0, tokenVersion: 0 } }],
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
    const userUpdate = await db.collection("users").updateOne(
      { _id: app.userId },
      { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } }
    );
    if (userUpdate.matchedCount !== 1) {
      await db.collection("sellerApplications").updateOne(
        { _id: app._id, status: "approved", reviewedBy: new ObjectId(adminId) },
        { $set: { status: "pending", reviewedBy: null, reviewedAt: null, updatedAt: new Date() } }
      );
      throw Object.assign(new Error("Applicant account no longer exists"), { statusCode: 409 });
    }
    await createNotification(
      db,
      app.userId,
      "seller_application_approved",
      "Your seller application has been approved. You can now create listings.",
      { applicationId: app._id.toString() }
    );
  } else {
    const userUpdate = await db.collection("users").updateOne(
      { _id: app.userId },
      { $set: { role: "user", sellerStatus: "rejected", updatedAt: new Date() } }
    );
    if (userUpdate.matchedCount !== 1) {
      await db.collection("sellerApplications").updateOne(
        { _id: app._id, status: "rejected", reviewedBy: new ObjectId(adminId) },
        { $set: { status: "pending", reviewedBy: null, reviewedAt: null, updatedAt: new Date() } }
      );
      throw Object.assign(new Error("Applicant account no longer exists"), { statusCode: 409 });
    }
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