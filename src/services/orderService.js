import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import { createNotification } from "./notificationService.js";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const toCents = (value) => Math.round(Number(value || 0) * 100);
const fromCents = (value) => value / 100;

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
        { $project: { passwordHash: 0, tokenVersion: 0 } },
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
        { $project: { passwordHash: 0, tokenVersion: 0 } },
      ],
      as: "seller",
    },
  },
  { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "stores",
      localField: "storeId",
      foreignField: "_id",
      as: "store",
    },
  },
  { $unwind: { path: "$store", preserveNullAndEmptyArrays: true } },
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
    store: order.store || null,
  }));

export const createOrder = async (buyerId, shippingAddress, paymentMethod = "stripe") => {
  const db = getDB();
  if (!["stripe", "cod"].includes(paymentMethod)) {
    throw Object.assign(new Error("Choose Stripe or cash on delivery"), { statusCode: 400 });
  }
  if (!shippingAddress || typeof shippingAddress !== "object" ||
      !["name", "phone", "street", "city", "zip"].every((key) => String(shippingAddress[key] || "").trim())) {
    throw Object.assign(new Error("Name, phone and a complete delivery address are required"), { statusCode: 400 });
  }

  const buyer = await db.collection("users").findOne(
    { _id: new ObjectId(buyerId) },
    { projection: { email: 1, name: 1, isBanned: 1 } }
  );
  if (!buyer) throw Object.assign(new Error("Buyer not found"), { statusCode: 404 });
  if (buyer.isBanned) throw Object.assign(new Error("Account is banned"), { statusCode: 403 });

  const cart = await db.collection("carts").findOne({ userId: new ObjectId(buyerId) });
  if (!cart?.items?.length) {
    throw Object.assign(new Error("Your cart is empty"), { statusCode: 400 });
  }

  const items = [];
  let subtotalCents = 0;
  let savingsCents = 0;
  const reserved = [];
  let store = null;
  for (const cartItem of cart.items) {
    const product = await db.collection("listings").findOne({ _id: cartItem.productId });
    if (!product || product.status !== "approved" || product.deletedAt || !product.storeId) {
      throw Object.assign(new Error("A product in your cart is no longer available"), { statusCode: 400 });
    }
    if (product.sellerId.toString() === String(buyerId)) {
      throw Object.assign(new Error("You cannot order products from your own store"), { statusCode: 400 });
    }
    if (store && store._id.toString() !== product.storeId.toString()) {
      throw Object.assign(new Error("A cart can contain products from one store at a time"), { statusCode: 400 });
    }
    store = await db.collection("stores").findOne({ _id: product.storeId, isActive: true });
    if (!store) throw Object.assign(new Error("A store in your cart is not accepting orders"), { statusCode: 400 });
    if (!Number.isInteger(cartItem.quantity) || cartItem.quantity < 1 || product.stock < cartItem.quantity) {
      throw Object.assign(new Error(`${product.title} does not have enough stock`), { statusCode: 409 });
    }
    const unitPriceCents = toCents(product.discountPrice || product.price);
    const originalUnitPriceCents = toCents(product.price);
    const lineTotalCents = unitPriceCents * cartItem.quantity;
    items.push({
      productId: product._id,
      title: product.title,
      image: product.images?.[0] || null,
      unit: product.unit || "each",
      quantity: cartItem.quantity,
      unitPrice: fromCents(unitPriceCents),
      originalUnitPrice: fromCents(originalUnitPriceCents),
      lineTotal: fromCents(lineTotalCents),
    });
    subtotalCents += lineTotalCents;
    savingsCents += Math.max(0, originalUnitPriceCents - unitPriceCents) * cartItem.quantity;
  }

  const deliveryFeeCents = subtotalCents >= 5000 ? 0 : 499;
  const deliveryFee = fromCents(deliveryFeeCents);
  const amount = fromCents(subtotalCents + deliveryFeeCents);
  try {
    for (const item of cart.items) {
      const result = await db.collection("listings").updateOne(
        { _id: item.productId, status: "approved", stock: { $gte: item.quantity } },
        [{
          $set: {
            stock: { $subtract: ["$stock", item.quantity] },
            isAvailable: { $gt: [{ $subtract: ["$stock", item.quantity] }, 0] },
            updatedAt: new Date(),
          },
        }]
      );
      if (result.modifiedCount !== 1) {
        throw Object.assign(new Error("Product stock changed while placing your order. Review your cart and try again."), {
          statusCode: 409,
        });
      }
      reserved.push(item);
    }
  } catch (err) {
    await Promise.all(reserved.map((item) => db.collection("listings").updateOne(
      { _id: item.productId },
      [{
        $set: {
          stock: { $add: ["$stock", item.quantity] },
          isAvailable: { $gt: [{ $add: ["$stock", item.quantity] }, 0] },
          updatedAt: new Date(),
        },
      }]
    )));
    throw err;
  }

  const now = new Date();
  const orderDoc = {
    buyerId: new ObjectId(buyerId),
    sellerId: store.managerId,
    storeId: store._id,
    listingId: items[0].productId,
    items,
    subtotal: fromCents(subtotalCents),
    savings: fromCents(savingsCents),
    deliveryFee,
    amount,
    paymentMethod,
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress: Object.fromEntries(
      ["name", "phone", "street", "city", "zip"].map((key) => [key, String(shippingAddress[key]).trim()])
    ),
    buyerEmail: buyer.email,
    inventoryReserved: true,
    createdAt: now,
    updatedAt: now,
  };

  let result;
  try {
    result = await db.collection("orders").insertOne(orderDoc);
    if (paymentMethod === "cod") {
      await db.collection("payments").insertOne({
        orderId: result.insertedId.toString(),
        amount,
        method: "cod",
        status: "pending",
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (err) {
    if (result?.insertedId) {
      await db.collection("orders").deleteOne({ _id: result.insertedId, status: "pending" });
    }
    await Promise.all(reserved.map((item) => db.collection("listings").updateOne(
      { _id: item.productId },
      [{
        $set: {
          stock: { $add: ["$stock", item.quantity] },
          isAvailable: { $gt: [{ $add: ["$stock", item.quantity] }, 0] },
          updatedAt: new Date(),
        },
      }]
    )));
    throw err;
  }
  if (paymentMethod === "cod") {
    await db.collection("carts").deleteOne({ userId: new ObjectId(buyerId) });
  }
  return { ...orderDoc, _id: result.insertedId };
};

export const getOrderById = async (id, viewer = null) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(id, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  const isBuyer = viewer && order.buyerId.toString() === viewer.userId;
  const isSeller = viewer && order.sellerId.toString() === viewer.userId &&
    order.storeId?.toString() === viewer.storeId;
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
  if (match.sellerId) {
    const manager = await db.collection("users").findOne(
      { _id: match.sellerId },
      { projection: { storeId: 1 } }
    );
    if (!manager?.storeId) {
      return { orders: [], total: 0, page, limit, totalPages: 0 };
    }
    match.storeId = manager.storeId;
  }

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

  const dataPipeline = searchMatch
    ? [
        ...orderPipeline(match, sort, 0, 1).slice(0, -2),
        searchMatch,
        { $sort: sort },
        { $skip: skip },
        { $limit: limit },
      ]
    : orderPipeline(match, sort, skip, limit);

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
  confirmed: ["preparing", "cancelled", "refunded"],
  preparing: ["out_for_delivery", "shipped", "cancelled", "refunded"],
  out_for_delivery: ["delivered", "cancelled", "refunded"],
  shipped: ["delivered", "cancelled", "refunded"],
  delivered: ["refunded"],
  cancelled: [],
  refunded: [],
};

const roleAllowedTransitions = {
  user: {
    pending: ["cancelled"],
    out_for_delivery: ["delivered"],
    shipped: ["delivered"],
  },
  seller: {
    pending: ["confirmed", "cancelled"],
    confirmed: ["preparing", "cancelled"],
    preparing: ["out_for_delivery", "shipped"],
  },
};

export const updateOrderStatus = async (id, status, userId, userRole, storeId = null) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(id, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  if (!["pending", "confirmed", "preparing", "out_for_delivery", "shipped", "delivered", "cancelled", "refunded"].includes(status)) {
    throw Object.assign(new Error("Invalid order status"), { statusCode: 400 });
  }

  const isAdmin = userRole === "admin";
  const isSeller = userRole === "seller" &&
    order.sellerId.toString() === String(userId) &&
    order.storeId?.toString() === String(storeId);
  const isBuyer = userRole === "user" && order.buyerId.toString() === String(userId);
  if (!isAdmin && !isSeller && !isBuyer) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }

  if (!validTransitions[order.status]?.includes(status)) {
    throw Object.assign(new Error(`Cannot transition from ${order.status} to ${status}`), { statusCode: 400 });
  }

  if (status === "confirmed" && order.paymentMethod === "stripe" && order.paymentStatus !== "paid") {
    throw Object.assign(new Error("A Stripe order can only be confirmed after payment"), { statusCode: 409 });
  }

  if (!isAdmin) {
    const allowedForRole = roleAllowedTransitions[userRole]?.[order.status] || [];
    if (!allowedForRole.includes(status)) {
      throw Object.assign(new Error(`Role ${userRole} cannot transition order from ${order.status} to ${status}`), { statusCode: 403 });
    }
  }
  if (status === "cancelled" && order.paymentMethod === "stripe") {
    const pendingPayment = await db.collection("payments").findOne({
      orderId: order._id.toString(),
      status: "pending",
    });
    if (pendingPayment) {
      throw Object.assign(new Error("The Stripe checkout session must be cancelled before this order can be cancelled"), { statusCode: 409 });
    }
  }

  const now = new Date();
  const set = { status, updatedAt: now };
  if (status === "refunded") set.paymentStatus = "refunded";
  if (status === "delivered" && order.paymentMethod === "cod") set.paymentStatus = "paid";

  const result = await db.collection("orders").findOneAndUpdate(
    { _id: order._id, status: order.status },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  if (!result.value) {
    throw Object.assign(new Error("Order status changed. Refresh and try again."), { statusCode: 409 });
  }
  if (status === "cancelled" && order.inventoryReserved && order.paymentStatus !== "paid") {
    await Promise.all((order.items || [{ productId: order.listingId, quantity: 1 }]).map((item) =>
      db.collection("listings").updateOne(
        { _id: item.productId },
        [{
          $set: {
            stock: { $add: ["$stock", item.quantity] },
            isAvailable: { $gt: [{ $add: ["$stock", item.quantity] }, 0] },
            updatedAt: new Date(),
          },
        }]
      )
    ));
    await db.collection("orders").updateOne({ _id: order._id }, { $set: { inventoryReserved: false } });
  }
  if (status === "delivered" && order.paymentMethod === "cod") {
    await db.collection("payments").updateOne(
      { orderId: order._id.toString(), method: "cod" },
      {
        $set: {
          transactionId: `COD-${order._id.toString()}`,
          status: "paid",
          paidAt: now,
          updatedAt: now,
        },
        $setOnInsert: {
          orderId: order._id.toString(),
          amount: order.amount,
          method: "cod",
          createdAt: now,
        },
      },
      { upsert: true }
    );
  } else if (status === "cancelled") {
    await db.collection("payments").updateOne(
      { orderId: order._id.toString(), status: "pending" },
      { $set: { status: "cancelled", updatedAt: now } }
    );
  } else if (status === "refunded") {
    await db.collection("payments").updateOne(
      { orderId: order._id.toString(), status: "paid" },
      { $set: { status: "refunded", updatedAt: now } }
    );
  }

  const shortId = order._id.toString().slice(-6);
  const notifyTarget = userRole === "seller" ? order.buyerId : order.sellerId;
  createNotification(
    db,
    notifyTarget,
    "order_status",
    `Order #${shortId} status updated to ${status}.`,
    { orderId: order._id.toString(), status }
  ).catch((err) => console.warn("Order notification failed:", err.message));

  return shape([result.value])[0];
};

export const markDelivered = async (orderId, buyerId) =>
  updateOrderStatus(orderId, "delivered", buyerId, "user");

export const markShipped = async (orderId, sellerId, storeId) =>
  updateOrderStatus(orderId, "shipped", sellerId, "seller", storeId);