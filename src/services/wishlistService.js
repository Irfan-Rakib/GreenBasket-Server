import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const listingPipeline = (match) => [
  { $match: match },
  {
    $lookup: {
      from: "categories",
      localField: "categoryId",
      foreignField: "_id",
      as: "category",
    },
  },
  { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "users",
      let: { sellerId: "$sellerId" },
      pipeline: [
        { $match: { $expr: { $eq: ["$_id", "$$sellerId"] } } },
        { $project: { passwordHash: 0, tokenVersion: 0 } },
      ],
      as: "seller",
    },
  },
  { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  { $sort: { createdAt: -1 } },
];

export const addToWishlist = async (userId, listingId) => {
  const db = getDB();
  const userObjectId = toObjectId(userId, "user");
  const listingObjectId = toObjectId(listingId, "listingId");

  const listing = await db.collection("listings").findOne({
    _id: listingObjectId,
    status: "approved",
    deletedAt: null,
  });
  if (!listing) throw Object.assign(new Error("Listing not available"), { statusCode: 404 });

  const doc = { userId: userObjectId, listingId: listingObjectId, createdAt: new Date() };
  try {
    const result = await db.collection("wishlist").insertOne(doc);
    return { ...doc, _id: result.insertedId };
  } catch (err) {
    if (err.code === 11000) {
      throw Object.assign(new Error("Already in wishlist"), { statusCode: 409 });
    }
    throw err;
  }
};

export const removeFromWishlist = async (userId, listingId) => {
  const db = getDB();
  const result = await db.collection("wishlist").deleteOne({
    userId: toObjectId(userId, "user"),
    listingId: toObjectId(listingId, "listingId"),
  });
  if (result.deletedCount === 0) {
    throw Object.assign(new Error("Wishlist item not found"), { statusCode: 404 });
  }
  return { removed: true };
};

export const getWishlist = async (userId) => {
  const db = getDB();
  const items = await db.collection("wishlist").find({ userId: toObjectId(userId, "user") }).toArray();
  if (items.length === 0) return [];

  const listings = await db.collection("listings").aggregate(
    listingPipeline({ _id: { $in: items.map((item) => item.listingId) }, status: "approved", deletedAt: null })
  ).toArray();

  return listings.map((listing) => ({ ...listing, category: listing.category || null, seller: listing.seller || null }));
};

export const isInWishlist = async (userId, listingId) => {
  const db = getDB();
  const item = await db.collection("wishlist").findOne({
    userId: toObjectId(userId, "user"),
    listingId: toObjectId(listingId, "listingId"),
  });
  return !!item;
};