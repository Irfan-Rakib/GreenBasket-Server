import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const orderPipeline = (match, sort, skip, limit) => [
  { $match: match },
  {
    $lookup: {
      from: "listings",
      localField: "listingId",
      foreignField: "_id",
      as: "listing",
    },
  },
  { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "users",
      let: { buyerId: "$buyerId" },
      pipeline: [
        { $match: { $expr: { $eq: ["$_id", "$$buyerId"] } } },
        { $project: { passwordHash: 0 } },
      ],
      as: "buyer",
    },
  },
  { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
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

const shape = (orders) =>
  orders.map((order) => ({
    ...order,
    listing: order.listing || null,
    buyer: order.buyer || null,
    seller: order.seller || null,
  }));

export const createOrder = async (buyerId, listingId, shippingAddress) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: toObjectId(listingId, "listingId") });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  if (listing.status !== "approved" || listing.deletedAt) {
    throw Object.assign(new Error("Listing is not available for purchase"), { statusCode: 400 });
  }
  if (listing.sellerId.toString() === String(buyerId)) {
    throw Object.assign(new Error("You cannot buy your own listing"), { statusCode: 400 });
  }

  const buyer = await db.collection("users").findOne(
    { _id: new ObjectId(buyerId) },
    { projection: { email: 1, name: 1, isBanned: 1 } }
  );
  if (!buyer) throw Object.assign(new Error("Buyer not found"), { statusCode: 404 });
  if (buyer.isBanned) throw Object.assign(new Error("Account is banned"), { statusCode: 403 });

  const existingPending = await db.collection("orders").findOne({
    listingId: listing._id,
    buyerId: new ObjectId(buyerId),
    status: "pending",
    paymentStatus: "unpaid",
  });
  if (existingPending) {
    return { ...existingPending, _id: existingPending._id.toString() };
  }

  const activeOrder = await db.collection("orders").findOne({
    listingId: listing._id,
    status: { $in: ["pending", "confirmed", "shipped"] },
  });
  if (activeOrder) {
    throw Object.assign(new Error("An active order already exists for this listing"), { statusCode: 409 });
  }

  if (!shippingAddress || typeof shippingAddress !== "object" || Object.keys(shippingAddress).length === 0) {
    throw Object.assign(new Error("Shipping address is required"), { statusCode: 400 });
  }

  const orderDoc = {
    buyerId: new ObjectId(buyerId),
    sellerId: listing.sellerId,
    listingId: listing._id,
    amount: listing.price,
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress,
    buyerEmail: buyer.email,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await db.collection("orders").insertOne(orderDoc);
  return { ...orderDoc, _id: result.insertedId };
};

export const getOrderById = async (id, viewer = null) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(id, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  const isBuyer = viewer && order.buyerId.toString() === viewer.userId;
  const isSeller = viewer && order.sellerId.toString() === viewer.userId;
  const isAdmin = viewer?.role === "admin";
  if (!isBuyer && !isSeller && !isAdmin) {
    throw Object.assign(new Error("Not authorized to view this order"), { statusCode: 403 });
  }

  const [detail] = await db.collection("orders").aggregate(
    orderPipeline({ _id: order._id }, { createdAt: -1 }, 0, 1)
  ).toArray();
  return shape(detail ? [detail] : [order])[0];
};

export const getOrders = async (filter = {}, options = {}) => {
  const db = getDB();
  const page = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(options.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const match = { ...filter };
  if (match.buyerId && typeof match.buyerId === "string") match.buyerId = new ObjectId(match.buyerId);
  if (match.sellerId && typeof match.sellerId === "string") match.sellerId = new ObjectId(match.sellerId);
  if (match.listingId && typeof match.listingId === "string") match.listingId = new ObjectId(match.listingId);

  const sort = { createdAt: -1 };
  const search = options.search ? escapeRegex(String(options.search)) : null;
  const searchMatch = search
    ? {
        $match: {
          $or: [
            { $expr: { $eq: [{ $toString: "$_id" }, search] } },
            { "listing.title": { $regex: search, $options: "i" } },
            { "buyer.name": { $regex: search, $options: "i" } },
            { "seller.name": { $regex: search, $options: "i" } },
          ],
        },
      }
    : null;

  const dataPipeline = [
    ...orderPipeline(match, sort, skip, limit),
    ...(searchMatch ? [searchMatch] : []),
  ];

  const orders = shape(await db.collection("orders").aggregate(dataPipeline).toArray());

  const total = search
    ? await db.collection("orders").aggregate([
        ...orderPipeline(match, sort, 0, 1).slice(0, -2),
        searchMatch,
        { $count: "total" },
      ]).then((rows) => rows[0]?.total || 0)
    : await db.collection("orders").countDocuments(match);

  return { orders, total, page, limit, totalPages: Math.ceil(total / limit) };
};

const validTransitions = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["shipped", "cancelled"],
  shipped: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
  refunded: [],
};

export const updateOrderStatus = async (id, status, userId, userRole) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(id, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  if (!["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"].includes(status)) {
    throw Object.assign(new Error("Invalid order status"), { statusCode: 400 });
  }

  const isAdmin = userRole === "admin";
  const isSeller = userRole === "seller" && order.sellerId.toString() === String(userId);
  const isBuyer = userRole === "user" && order.buyerId.toString() === String(userId);
  if (!isAdmin && !isSeller && !isBuyer) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }

  if (!validTransitions[order.status]?.includes(status)) {
    throw Object.assign(new Error(`Cannot transition from ${order.status} to ${status}`), { statusCode: 400 });
  }

  const set = { status, updatedAt: new Date() };
  if (status === "refunded") set.paymentStatus = "refunded";

  const result = await db.collection("orders").findOneAndUpdate(
    { _id: order._id },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  return shape([result.value])[0];
};

export const markDelivered = async (orderId, buyerId) =>
  updateOrderStatus(orderId, "delivered", buyerId, "user");

export const markShipped = async (orderId, sellerId) =>
  updateOrderStatus(orderId, "shipped", sellerId, "seller");