import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const createListing = async (sellerId, data) => {
  const db = getDB();
  const { title, description, categoryId, condition, price, location, images } = data;

  const listingDoc = {
    title,
    description,
    images: Array.isArray(images) ? images : [],
    price: Number(price),
    categoryId: categoryId ? new ObjectId(categoryId) : null,
    condition,
    location: location || "",
    sellerId: new ObjectId(sellerId),
    status: "pending",
    isFeatured: false,
    views: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await db.collection("listings").insertOne(listingDoc);
  return { ...listingDoc, _id: result.insertedId };
};

export const getListings = async (filter = {}, options = {}) => {
  const db = getDB();
  const { page = 1, limit = 20, sort = "createdAt", order = "desc", search } = options;
  const query = { ...filter };

  if (search) {
    query.$text = { $search: search };
  }

  const skip = (page - 1) * limit;
  const sortObj = {};
  if (sort === "price") sortObj.price = order === "asc" ? 1 : -1;
  else if (sort === "views") sortObj.views = -1;
  else sortObj.createdAt = order === "asc" ? 1 : -1;

  const [listings, total] = await Promise.all([
    db.collection("listings").find(query).sort(sortObj).skip(skip).limit(limit).toArray(),
    db.collection("listings").countDocuments(query),
  ]);

  return {
    listings,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    hasMore: page * limit < total,
  };
};

export const getListingById = async (id) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: new ObjectId(id) });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  return listing;
};

export const incrementViews = async (id) => {
  const db = getDB();
  await db.collection("listings").updateOne({ _id: new ObjectId(id) }, { $inc: { views: 1 } });
};

export const updateListing = async (id, sellerId, updates) => {
  const db = getDB();
  const allowed = ["title", "description", "categoryId", "condition", "price", "location", "images"];
  const set = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) set[key] = updates[key];
  }
  set.updatedAt = new Date();

  const listing = await db.collection("listings").findOne({ _id: new ObjectId(id) });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  if (listing.sellerId.toString() !== sellerId.toString()) {
    throw Object.assign(new Error("Not authorized to edit this listing"), { statusCode: 403 });
  }

  const result = await db.collection("listings").findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: set },
    { returnDocument: "after" }
  );
  return result.value;
};

export const deleteListing = async (id, sellerId) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: new ObjectId(id) });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  if (listing.sellerId.toString() !== sellerId.toString()) {
    throw Object.assign(new Error("Not authorized to delete this listing"), { statusCode: 403 });
  }

  await db.collection("listings").deleteOne({ _id: new ObjectId(id) });
  return { deleted: true };
};

export const adminUpdateListingStatus = async (id, status, isFeatured) => {
  const db = getDB();
  const set = {};
  if (status) set.status = status;
  if (isFeatured !== undefined) set.isFeatured = isFeatured;

  const result = await db.collection("listings").findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: set },
    { returnDocument: "after" }
  );
  if (!result.value) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  return result.value;
};

export const getMyListings = async (sellerId, options = {}) => {
  return getListings({ sellerId: new ObjectId(sellerId) }, options);
};
