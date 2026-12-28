import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const createReview = async (orderId, reviewerId, data) => {
  const db = getDB();
  const { rating, comment, sellerId, listingId } = data;

  const order = await db.collection("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.buyerId.toString() !== reviewerId.toString()) {
    throw Object.assign(new Error("Not authorized to review this order"), { statusCode: 403 });
  }
  if (order.status !== "delivered") {
    throw Object.assign(new Error("Can only review delivered orders"), { statusCode: 400 });
  }

  const existing = await db.collection("reviews").findOne({ orderId: orderId.toString() });
  if (existing) throw Object.assign(new Error("Review already exists for this order"), { statusCode: 409 });

  if (rating < 1 || rating > 5) throw Object.assign(new Error("Rating must be 1-5"), { statusCode: 400 });

  const doc = {
    orderId: orderId.toString(),
    reviewerId: reviewerId.toString(),
    sellerId: sellerId || order.sellerId.toString(),
    listingId: listingId || order.listingId.toString(),
    rating: Number(rating),
    comment: comment || "",
    createdAt: new Date(),
  };

  const result = await db.collection("reviews").insertOne(doc);
  return { ...doc, _id: result.insertedId };
};

export const getReviewsForSeller = async (sellerId) => {
  const db = getDB();
  return db.collection("reviews").find({ sellerId }).sort({ createdAt: -1 }).toArray();
};

export const getReviewsForListing = async (listingId) => {
  const db = getDB();
  return db.collection("reviews").find({ listingId }).sort({ createdAt: -1 }).toArray();
};

export const deleteReview = async (reviewId, adminId) => {
  const db = getDB();
  const result = await db.collection("reviews").deleteOne({ _id: new ObjectId(reviewId) });
  return { deleted: result.deletedCount > 0 };
};
