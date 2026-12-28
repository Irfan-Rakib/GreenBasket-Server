import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import Stripe from "stripe";

let stripeClient;

const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw Object.assign(new Error("Stripe is not configured. Set STRIPE_SECRET_KEY."), { statusCode: 500 });
  }
  if (!stripeClient) stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
};

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const currency = "usd";

export const createCheckoutSession = async (orderId) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(orderId, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.paymentStatus === "paid") {
    throw Object.assign(new Error("Order already paid"), { statusCode: 400 });
  }
  if (["cancelled", "refunded"].includes(order.status)) {
    throw Object.assign(new Error("Order is not eligible for payment"), { statusCode: 400 });
  }

  const listing = await db.collection("listings").findOne({ _id: order.listingId });
  if (!listing || listing.status !== "approved") {
    throw Object.assign(new Error("Listing is no longer available"), { statusCode: 400 });
  }

  const amount = Math.round(Number(order.amount) * 100);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error("Order amount is invalid"), { statusCode: 400 });
  }

  const existing = await db.collection("payments").findOne({ orderId: order._id.toString() });
  if (existing?.status === "pending") {
    try {
      const current = await getStripe().checkout.sessions.retrieve(existing.transactionId);
      if (current.status === "open") {
        return { sessionId: current.id, url: current.url, paymentId: existing._id.toString() };
      }
    } catch (err) {
      console.warn("Could not retrieve existing Stripe session:", err.message);
    }
  }

  const session = await getStripe().checkout.sessions.create({
    payment_method_types: ["card"],
    billing_address_collection: "auto",
    customer_email: order.buyerEmail || undefined,
    line_items: [
      {
        price_data: {
          currency,
          product_data: { name: listing.title },
          unit_amount: amount,
        },
        quantity: 1,
      },
    ],
    mode: "payment",
    success_url: `${process.env.FRONTEND_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${process.env.FRONTEND_URL}/payment/cancel?orderId=${order._id}`,
    metadata: {
      orderId: order._id.toString(),
      listingId: order.listingId.toString(),
      buyerId: order.buyerId.toString(),
      sellerId: order.sellerId.toString(),
      buyerEmail: order.buyerEmail || "",
      productTitle: listing.title,
      amount: String(order.amount),
      currency,
    },
    client_reference_id: order._id.toString(),
  });

  const paymentDoc = {
    orderId: order._id.toString(),
    transactionId: session.id,
    amount: order.amount,
    method: "stripe",
    status: "pending",
    gatewayResponse: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  if (existing) {
    await db.collection("payments").updateOne(
      { _id: existing._id },
      { $set: { ...paymentDoc, updatedAt: new Date() } }
    );
  } else {
    await db.collection("payments").insertOne(paymentDoc);
  }

  return { sessionId: session.id, url: session.url, paymentId: paymentDoc._id.toString() };
};

export const verifyPayment = async (sessionId, userId) => {
  const db = getDB();
  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  const payment = await db.collection("payments").findOne({ transactionId: sessionId });
  if (!payment) throw Object.assign(new Error("Payment record not found"), { statusCode: 404 });

  if (payment.status === "paid") {
    const order = await db.collection("orders").findOne({ _id: new ObjectId(payment.orderId) });
    return { payment, order, alreadyProcessed: true };
  }

  const order = await db.collection("orders").findOne({ _id: new ObjectId(payment.orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.buyerId.toString() !== String(userId)) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }

  const metadata = session.metadata || {};
  const expectedAmount = Math.round(Number(order.amount) * 100);
  const amountMatches = session.amount_total === expectedAmount;
  const currencyMatches = session.currency === currency;
  const orderMatches = metadata.orderId === order._id.toString()
    && metadata.buyerId === order.buyerId.toString()
    && metadata.listingId === order.listingId.toString()
    && session.client_reference_id === order._id.toString();

  if (!amountMatches || !currencyMatches || !orderMatches) {
    throw Object.assign(new Error("Payment details do not match this order"), { statusCode: 400 });
  }

  if (session.payment_status === "paid") {
    const now = new Date();
    const paymentUpdate = await db.collection("payments").updateOne(
      { _id: payment._id, status: "pending" },
      {
        $set: {
          status: "paid",
          transactionId: session.id,
          gatewayResponse: session,
          paidAt: now,
          updatedAt: now,
        },
      }
    );

    if (paymentUpdate.matchedCount === 1) {
      await db.collection("orders").updateOne(
        { _id: order._id, status: "pending" },
        { $set: { paymentStatus: "paid", status: "confirmed", updatedAt: now } }
      );
      await db.collection("listings").updateOne(
        { _id: order.listingId, status: "approved" },
        { $set: { status: "sold", updatedAt: now } }
      );
    }

    const updatedPayment = await db.collection("payments").findOne({ _id: payment._id });
    const updatedOrder = await db.collection("orders").findOne({ _id: order._id });
    return { payment: updatedPayment, order: updatedOrder, alreadyProcessed: false };
  }

  if (["unpaid", "incomplete", "no_payment_required"].includes(session.payment_status)) {
    return { payment, order, alreadyProcessed: false, status: session.payment_status };
  }

  const now = new Date();
  await db.collection("payments").updateOne(
    { _id: payment._id, status: "pending" },
    { $set: { status: "failed", gatewayResponse: session, updatedAt: now } }
  );
  const updatedPayment = await db.collection("payments").findOne({ _id: payment._id });
  return { payment: updatedPayment, order, alreadyProcessed: false, status: session.payment_status };
};

export const getAllPayments = async () => {
  const db = getDB();
  return db.collection("payments").aggregate([
    { $sort: { createdAt: -1 } },
    {
      $lookup: {
        from: "orders",
        localField: "orderId",
        foreignField: "_id",
        as: "order",
      },
    },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "users",
        let: { buyerId: "$order.buyerId" },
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
        let: { sellerId: "$order.sellerId" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$sellerId"] } } },
          { $project: { passwordHash: 0 } },
        ],
        as: "seller",
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  ]).toArray();
};

export const getPaymentStatus = async (sessionId, viewer) => {
  const db = getDB();
  const payment = await db.collection("payments").findOne({ transactionId: sessionId });
  if (!payment) throw Object.assign(new Error("Payment record not found"), { statusCode: 404 });

  const order = await db.collection("orders").findOne({ _id: new ObjectId(payment.orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  const isBuyer = order.buyerId.toString() === String(viewer.userId);
  const isSeller = order.sellerId.toString() === String(viewer.userId);
  const isAdmin = viewer.role === "admin";
  if (!isBuyer && !isSeller && !isAdmin) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }

  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  return { session, payment, order };
};