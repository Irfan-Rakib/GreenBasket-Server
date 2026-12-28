import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

export const createReview = async (orderId, reviewerId, data) => {
  const db = getDB();
  const { rating, comment } = data;

  const order = await db.collection("orders").findOne({ _id: toObjectId(orderId, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.buyerId.toString() !== String(reviewerId)) {
    throw Object.assign(new Error("Not authorized to review this order"), { statusCode: 403 });
  }
  if (order.status !== "delivered") {
    throw Object.assign(new Error("Can only review delivered orders"), { statusCode: 400 });
  }

  const parsedRating = Number(rating);
  if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
    throw Object.assign(new Error("Rating must be an integer between 1 and 5"), { statusCode: 400 });
  }

  const existing = await db.collection("reviews").findOne({ orderId: order._id });
  if (existing) throw Object.assign(new Error("Review already exists for this order"), { statusCode: 409 });

  const doc = {
    orderId: order._id,
    reviewerId: order.buyerId,
    sellerId: order.sellerId,
    listingId: order.listingId,
    rating: parsedRating,
    comment: comment || "",
    createdAt: new Date(),
  };

  try {
    const result = await db.collection("reviews").insertOne(doc);
    return { ...doc, _id: result.insertedId };
  } catch (err) {
    if (err.code === 11000) {
      throw Object.assign(new Error("Review already exists for this order"), { statusCode: 409 });
    }
    throw err;
  }
};

const reviewPipeline = (match) => [
  { $match: match },
  {
    $lookup: {
      from: "users",
      localField: "reviewerId",
      foreignField: "_id",
      as: "reviewer",
      pipeline: [{ $project: { passwordHash: 0, tokenVersion: 0 } }],
    },
  },
  { $unwind: { path: "$reviewer", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "listings",
      localField: "listingId",
      foreignField: "_id",
      as: "listing",
    },
  },
  { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
  { $sort: { createdAt: -1 } },
];

export const getReviewsForSeller = async (sellerId) => {
  const db = getDB();
  return db.collection("reviews").aggregate(reviewPipeline({ sellerId: toObjectId(sellerId, "sellerId") })).toArray();
};

export const getReviewsForListing = async (listingId) => {
  const db = getDB();
  return db.collection("reviews").aggregate(reviewPipeline({ listingId: toObjectId(listingId, "listingId") })).toArray();
};

export const getAllReviews = async () => {
  const db = getDB();
  return db.collection("reviews").aggregate(reviewPipeline({})).toArray();
};

export const getReviewsForUser = async (userId) => {
  const db = getDB();
  return db.collection("reviews").aggregate(reviewPipeline({ reviewerId: toObjectId(userId, "userId") })).toArray();
};

export const deleteReview = async (reviewId, userId, isAdmin) => {
  const db = getDB();
  const review = await db.collection("reviews").findOne({ _id: toObjectId(reviewId, "reviewId") });
  if (!review) throw Object.assign(new Error("Review not found"), { statusCode: 404 });
  if (!isAdmin && String(review.reviewerId) !== String(userId)) {
    throw Object.assign(new Error("Not authorized to delete this review"), { statusCode: 403 });
  }
  const result = await db.collection("reviews").deleteOne({ _id: review._id });
  return { deleted: result.deletedCount > 0 };
};