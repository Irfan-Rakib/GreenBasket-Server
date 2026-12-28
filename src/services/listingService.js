import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const PUBLIC_STATUS = "approved";
const CONDITIONS = ["new", "like-new", "used", "refurbished"];
const LISTING_STATUSES = ["pending", "approved", "rejected", "sold", "active"];

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildMatch = ({ filter = {}, options = {}, includeAll = false } = {}) => {
  const query = {};

  if (!includeAll) {
    query.status = PUBLIC_STATUS;
  } else if (filter.status) {
    query.status = filter.status;
  }

  if (options.search) {
    const escaped = escapeRegex(options.search);
    query.$or = [
      { title: { $regex: escaped, $options: "i" } },
      { description: { $regex: escaped, $options: "i" } },
    ];
  }

  if (filter.isFeatured === true || filter.isFeatured === "true") query.isFeatured = true;

  if (filter.categoryId) {
    const categoryId = /^[0-9a-fA-F]{24}$/.test(String(filter.categoryId))
      ? new ObjectId(filter.categoryId)
      : null;
    if (categoryId) query.categoryId = categoryId;
  }

  if (filter.minPrice !== undefined && filter.minPrice !== "") {
    const min = Number(filter.minPrice);
    if (Number.isFinite(min)) query.price = { ...(query.price || {}), $gte: min };
  }
  if (filter.maxPrice !== undefined && filter.maxPrice !== "") {
    const max = Number(filter.maxPrice);
    if (Number.isFinite(max)) query.price = { ...(query.price || {}), $lte: max };
  }

  if (filter.condition) {
    const conditions = String(filter.condition)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (conditions.length === 1) query.condition = conditions[0];
    else if (conditions.length > 1) query.condition = { $in: conditions };
  }

  if (filter.location) {
    query.location = { $regex: escapeRegex(String(filter.location)), $options: "i" };
  }

  return query;
};

const buildSort = (options = {}) => {
  const sort = options.sort || "newest";
  const order = options.order === "asc" ? 1 : -1;
  if (sort === "price") return { price: order, createdAt: -1 };
  if (sort === "views" || sort === "popular") return { views: -1, createdAt: -1 };
  if (sort === "oldest") return { createdAt: 1 };
  return { createdAt: -1 };
};

const withRelations = async (pipeline) => {
  const db = getDB();
  const docs = await db.collection("listings").aggregate(pipeline).toArray();
  return docs.map((listing) => ({
    ...listing,
    category: listing.category || null,
    seller: listing.seller || null,
  }));
};

const listingPipeline = (match, sort, skip, limit) => [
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
        { $project: { passwordHash: 0 } },
      ],
      as: "seller",
    },
  },
  { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  { $sort: sort },
  { $skip: skip },
  { $limit: limit },
];

export const createListing = async (sellerId, data) => {
  const db = getDB();
  const { title, description, categoryId, condition, price, location, images } = data;

  if (!title || !description || !categoryId || !condition || price === undefined || price === "") {
    throw Object.assign(new Error("Title, description, category, condition and price are required"), {
      statusCode: 400,
    });
  }
  if (!CONDITIONS.includes(condition)) {
    throw Object.assign(new Error("Invalid condition"), { statusCode: 400 });
  }
  const parsedPrice = Number(price);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    throw Object.assign(new Error("Price must be a positive number"), { statusCode: 400 });
  }

  const category = await db.collection("categories").findOne({ _id: toObjectId(categoryId, "categoryId") });
  if (!category) throw Object.assign(new Error("Category not found"), { statusCode: 404 });

  const listingDoc = {
    title: String(title).trim(),
    description: String(description).trim(),
    images: Array.isArray(images) ? images.map(String) : [],
    price: parsedPrice,
    categoryId: new ObjectId(categoryId),
    condition,
    location: location ? String(location).trim() : "",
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
  const includeAll = options.includeAll === true || options.admin === true;
  const query = buildMatch({ filter, options, includeAll });
  const page = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 12));
  const skip = (page - 1) * limit;
  const sort = buildSort(options);

  const [listings, total] = await Promise.all([
    withRelations(listingPipeline(query, sort, skip, limit)),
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

export const getListingById = async (id, viewer = null) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: toObjectId(id, "listingId") });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });

  const isOwner = viewer && listing.sellerId.toString() === viewer.userId;
  const isAdmin = viewer?.role === "admin";
  const isPublic = listing.status === PUBLIC_STATUS && !listing.deletedAt;

  if (!isPublic && !isOwner && !isAdmin) {
    throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  }

  if (isPublic) await incrementViews(id);

  const detail = await withRelations([
    { $match: { _id: listing._id } },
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
        localField: "sellerId",
        foreignField: "_id",
        as: "seller",
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  ]);
  return detail[0] || listing;
};

export const incrementViews = async (id) => {
  const db = getDB();
  await db.collection("listings").updateOne(
    { _id: toObjectId(id, "listingId"), status: PUBLIC_STATUS },
    { $inc: { views: 1 }, $set: { updatedAt: new Date() } }
  );
};

export const updateListing = async (id, sellerId, updates) => {
  const db = getDB();
  const allowed = ["title", "description", "categoryId", "condition", "price", "location", "images"];
  const set = {};

  for (const key of allowed) {
    if (updates[key] !== undefined) set[key] = updates[key];
  }
  if (Object.keys(set).length === 0) {
    throw Object.assign(new Error("No valid fields provided"), { statusCode: 400 });
  }

  const listing = await db.collection("listings").findOne({ _id: toObjectId(id, "listingId") });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  if (listing.sellerId.toString() !== String(sellerId)) {
    throw Object.assign(new Error("Not authorized to edit this listing"), { statusCode: 403 });
  }
  if (listing.status === "sold") {
    const activeOrders = await db.collection("orders").countDocuments({ listingId: listing._id });
    if (activeOrders > 0) {
      throw Object.assign(new Error("Cannot edit a sold listing with order history"), { statusCode: 400 });
    }
  }

  if (set.title !== undefined) set.title = String(set.title).trim();
  if (set.description !== undefined) set.description = String(set.description).trim();
  if (set.location !== undefined) set.location = String(set.location).trim();
  if (set.images !== undefined) set.images = Array.isArray(set.images) ? set.images.map(String) : set.images;
  if (set.condition !== undefined && !CONDITIONS.includes(set.condition)) {
    throw Object.assign(new Error("Invalid condition"), { statusCode: 400 });
  }
  if (set.price !== undefined) {
    const parsed = Number(set.price);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw Object.assign(new Error("Price must be a positive number"), { statusCode: 400 });
    }
    set.price = parsed;
  }
  if (set.categoryId !== undefined) {
    const category = await db.collection("categories").findOne({ _id: toObjectId(set.categoryId, "categoryId") });
    if (!category) throw Object.assign(new Error("Category not found"), { statusCode: 404 });
    set.categoryId = new ObjectId(set.categoryId);
  }

  if (listing.status === "approved" || listing.status === "active" || listing.status === "rejected") {
    set.status = "pending";
  }
  set.updatedAt = new Date();

  const result = await db.collection("listings").findOneAndUpdate(
    { _id: listing._id },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  return result.value;
};

export const deleteListing = async (id, sellerId) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: toObjectId(id, "listingId") });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  if (listing.sellerId.toString() !== String(sellerId)) {
    throw Object.assign(new Error("Not authorized to delete this listing"), { statusCode: 403 });
  }

  const result = await db.collection("listings").findOneAndUpdate(
    { _id: listing._id },
    { $set: { status: "rejected", deletedAt: new Date(), updatedAt: new Date() } },
    { returnDocument: "after", includeResultMetadata: true }
  );
  return { deleted: true, listing: result.value };
};

export const adminUpdateListingStatus = async (id, status, isFeatured) => {
  const db = getDB();
  if (!LISTING_STATUSES.includes(status)) {
    throw Object.assign(new Error("Invalid listing status"), { statusCode: 400 });
  }

  const set = { status, updatedAt: new Date() };
  if (isFeatured !== undefined) set.isFeatured = Boolean(isFeatured);
  if (status === "approved") set.deletedAt = null;

  const result = await db.collection("listings").findOneAndUpdate(
    { _id: toObjectId(id, "listingId") },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  if (!result.value) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  return result.value;
};

export const getMyListings = async (sellerId, options = {}) => {
  const db = getDB();
  const page = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 20));
  const skip = (page - 1) * limit;
  const query = { sellerId: new ObjectId(sellerId) };
  if (options.includeDeleted !== true) query.deletedAt = null;

  const sort = buildSort(options);
  const listings = await withRelations(listingPipeline(query, sort, skip, limit));
  const total = await db.collection("listings").countDocuments(query);

  return { listings, total, page, limit, totalPages: Math.ceil(total / limit) };
};