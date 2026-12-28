import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const addToWishlist = async (userId, listingId) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: new ObjectId(listingId) });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });

  const existing = await db.collection("wishlist").findOne({ userId, listingId });
  if (existing) throw Object.assign(new Error("Already in wishlist"), { statusCode: 409 });

  const doc = { userId, listingId: listingId.toString(), createdAt: new Date() };
  const result = await db.collection("wishlist").insertOne(doc);
  return { ...doc, _id: result.insertedId };
};

export const removeFromWishlist = async (userId, listingId) => {
  const db = getDB();
  const result = await db.collection("wishlist").deleteOne({ userId, listingId });
  return { removed: result.deletedCount > 0 };
};

export const getWishlist = async (userId) => {
  const db = getDB();
  const items = await db.collection("wishlist").find({ userId }).toArray();
  const listingIds = items.map((i) => new ObjectId(i.listingId));
  const listings = listingIds.length
    ? await db.collection("listings").find({ _id: { $in: listingIds } }).toArray()
    : [];
  return listings;
};

export const isInWishlist = async (userId, listingId) => {
  const db = getDB();
  const item = await db.collection("wishlist").findOne({ userId, listingId });
  return !!item;
};
