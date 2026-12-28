import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const createOrder = async (buyerId, listingId, shippingAddress) => {
  const db = getDB();
  const listing = await db.collection("listings").findOne({ _id: new ObjectId(listingId) });
  if (!listing) throw Object.assign(new Error("Listing not found"), { statusCode: 404 });
  if (listing.status !== "approved") throw Object.assign(new Error("Listing not available for purchase"), { statusCode: 400 });

  const sellerId = listing.sellerId;
  const amount = listing.price;

  const orderDoc = {
    buyerId: new ObjectId(buyerId),
    sellerId,
    listingId: new ObjectId(listingId),
    amount,
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress: shippingAddress || {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await db.collection("orders").insertOne(orderDoc);
  return { ...orderDoc, _id: result.insertedId };
};

export const getOrderById = async (id) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  return order;
};

export const getOrders = async (filter = {}, options = {}) => {
  const db = getDB();
  const { page = 1, limit = 20 } = options;
  const query = { ...filter };
  const skip = (page - 1) * limit;
  const [orders, total] = await Promise.all([
    db.collection("orders").find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    db.collection("orders").countDocuments(query),
  ]);
  return { orders, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const updateOrderStatus = async (id, status, userId, userRole) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  if (userRole === "seller" && order.sellerId.toString() !== userId.toString()) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }
  if (userRole === "user" && order.buyerId.toString() !== userId.toString()) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }

  const validTransitions = {
    pending: ["confirmed", "cancelled"],
    confirmed: ["shipped", "cancelled"],
    shipped: ["delivered", "cancelled"],
    delivered: [],
    cancelled: [],
    refunded: [],
  };

  if (!validTransitions[order.status]?.includes(status)) {
    throw Object.assign(new Error(`Cannot transition from ${order.status} to ${status}`), { statusCode: 400 });
  }

  const result = await db.collection("orders").findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: "after" }
  );
  return result.value;
};

export const markDelivered = async (orderId, buyerId) => {
  return updateOrderStatus(orderId, "delivered", buyerId, "user");
};

export const markShipped = async (orderId, sellerId) => {
  return updateOrderStatus(orderId, "shipped", sellerId, "seller");
};
