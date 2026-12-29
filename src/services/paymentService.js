import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
import { createNotification } from "./notificationService.js";
import { updateOrderStatus } from "./orderService.js";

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

const currency = "bdt";

export const createCheckoutSession = async (orderId, userId = null) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(orderId, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (userId && order.buyerId.toString() !== String(userId)) {
    throw Object.assign(new Error("Not authorized to pay for this order"), { statusCode: 403 });
  }
  if (order.paymentStatus === "paid") {
    throw Object.assign(new Error("Order already paid"), { statusCode: 400 });
  }
  if (["cancelled", "refunded"].includes(order.status)) {
    throw Object.assign(new Error("Order is not eligible for payment"), { statusCode: 400 });
  }

  if (order.paymentMethod !== "stripe") {
    throw Object.assign(new Error("This order is not configured for Stripe payment"), { statusCode: 400 });
  }

  const amount = Math.round(Number(order.amount) * 100);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw Object.assign(new Error("Order amount is invalid"), { statusCode: 400 });
  }

  const existing = await db.collection("payments").findOne({ orderId: order._id.toString() });
  if (existing?.status === "pending") {
    const current = await getStripe().checkout.sessions.retrieve(existing.transactionId);
    if (current.status === "open") {
      if (current.currency !== currency || current.amount_total !== amount) {
        await getStripe().checkout.sessions.expire(current.id);
      } else {
        if (!current.url) {
          throw Object.assign(new Error("Stripe has not returned a checkout link yet. Try again shortly."), { statusCode: 502 });
        }
        return { sessionId: current.id, url: current.url, paymentId: existing._id.toString() };
      }
    }
    if (current.status === "complete") {
      if (current.payment_status === "paid") {
        await verifyPayment(current.id, userId);
        return { sessionId: current.id, url: null, paymentId: existing._id.toString(), paid: true };
      }
      throw Object.assign(new Error("This Stripe checkout is complete but unpaid. Cancel it before choosing another payment method."), {
        statusCode: 409,
      });
    }
  }

  const lineItems = (order.items || []).map((item) => ({
    price_data: {
      currency,
      product_data: { name: `${item.title} (${item.unit || "each"})` },
      unit_amount: Math.round(Number(item.unitPrice) * 100),
    },
    quantity: item.quantity,
  }));
  if (Number(order.deliveryFee) > 0) {
    lineItems.push({
      price_data: {
        currency,
        product_data: { name: "Delivery" },
        unit_amount: Math.round(Number(order.deliveryFee) * 100),
      },
      quantity: 1,
    });
  }
  if (lineItems.length === 0) {
    throw Object.assign(new Error("Order has no products"), { statusCode: 400 });
  }
  const checkoutAmount = lineItems.reduce(
    (total, item) => total + item.price_data.unit_amount * item.quantity,
    0
  );
  if (checkoutAmount !== amount) {
    throw Object.assign(new Error("Stripe line items do not match the order total. Please rebuild your basket."), {
      statusCode: 409,
    });
  }

  const session = await getStripe().checkout.sessions.create({
    allowed_payment_method_types: ["card"],
    billing_address_collection: "auto",
    customer_email: order.buyerEmail || undefined,
    line_items: lineItems,
    mode: "payment",
    success_url: `${process.env.FRONTEND_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${process.env.FRONTEND_URL}/payment/cancel?orderId=${order._id}`,
    metadata: {
      orderId: order._id.toString(),
      listingId: order.listingId.toString(),
      buyerId: order.buyerId.toString(),
      sellerId: order.sellerId.toString(),
      buyerEmail: order.buyerEmail || "",
      productTitle: order.items?.[0]?.title || "Grocery order",
      amount: String(order.amount),
      currency,
    },
    client_reference_id: order._id.toString(),
  });
  if (!session.url) {
    throw Object.assign(new Error("Stripe did not return a checkout link. Try again or choose cash on delivery."), {
      statusCode: 502,
    });
  }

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

  let paymentId;
  if (existing) {
    await db.collection("payments").updateOne(
      { _id: existing._id },
      { $set: { ...paymentDoc, updatedAt: new Date() } }
    );
    paymentId = existing._id.toString();
  } else {
    const insertResult = await db.collection("payments").insertOne(paymentDoc);
    paymentId = insertResult.insertedId.toString();
  }

  return { sessionId: session.id, url: session.url, paymentId };
};

export const verifyPayment = async (sessionId, userId) => {
  if (!sessionId || typeof sessionId !== "string") {
    throw Object.assign(new Error("sessionId is required"), { statusCode: 400 });
  }
  const db = getDB();
  const payment = await db.collection("payments").findOne({ transactionId: sessionId });
  if (!payment) throw Object.assign(new Error("Payment record not found"), { statusCode: 404 });

  const order = await db.collection("orders").findOne({ _id: new ObjectId(payment.orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.buyerId.toString() !== String(userId)) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }
  if (payment.method !== "stripe" || order.paymentMethod !== "stripe") {
    throw Object.assign(new Error("This order does not use Stripe"), { statusCode: 400 });
  }

  if (payment.status === "paid") {
    return { payment, order, alreadyProcessed: true };
  }

  const session = await getStripe().checkout.sessions.retrieve(sessionId);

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
      const cart = await db.collection("carts").findOne({ userId: order.buyerId });
      const orderItems = order.items || [];
      const cartMatchesOrder = cart?.items?.length === orderItems.length &&
        orderItems.every((item) => cart.items.some((cartItem) =>
          cartItem.productId.toString() === item.productId.toString() && cartItem.quantity === item.quantity
        ));
      if (cartMatchesOrder) await db.collection("carts").deleteOne({ _id: cart._id });
      await Promise.all([
        createNotification(
          db,
          order.sellerId,
          "order_paid",
          `New confirmed order #${order._id.toString().slice(-6)} paid (৳${Number(order.amount).toFixed(2)}).`,
          { orderId: order._id.toString(), listingId: order.listingId.toString() }
        ),
        createNotification(
          db,
          order.buyerId,
          "payment_success",
          `Payment verified for order #${order._id.toString().slice(-6)} (৳${Number(order.amount).toFixed(2)}).`,
          { orderId: order._id.toString(), listingId: order.listingId.toString() }
        ),
      ]).catch((err) => console.warn("Payment notification failed:", err.message));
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

export const cancelCheckoutSession = async (orderId, userId) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: toObjectId(orderId, "orderId") });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });
  if (order.buyerId.toString() !== String(userId)) {
    throw Object.assign(new Error("Not authorized to cancel this checkout"), { statusCode: 403 });
  }
  if (order.paymentMethod !== "stripe") {
    throw Object.assign(new Error("This order does not use Stripe checkout"), { statusCode: 400 });
  }
  if (order.paymentStatus === "paid") {
    throw Object.assign(new Error("A paid order cannot be cancelled from checkout"), { statusCode: 409 });
  }

  const payment = await db.collection("payments").findOne({
    orderId: order._id.toString(),
    status: "pending",
  });
  if (payment) {
    const stripe = getStripe();
    let session = await stripe.checkout.sessions.retrieve(payment.transactionId);
    if (session.payment_status === "paid") {
      throw Object.assign(new Error("This checkout has already been paid"), { statusCode: 409 });
    }
    if (session.status === "open") {
      session = await stripe.checkout.sessions.expire(session.id);
    }
    await db.collection("payments").updateOne(
      { _id: payment._id, status: "pending" },
      { $set: { status: "cancelled", gatewayResponse: session, updatedAt: new Date() } }
    );
  }

  const cancelledOrder = await updateOrderStatus(order._id.toString(), "cancelled", userId, "user");
  return cancelledOrder;
};

export const getAllPayments = async () => {
  const db = getDB();
  return db.collection("payments").aggregate([
    { $sort: { createdAt: -1 } },
    {
      $lookup: {
        from: "orders",
        let: { orderObjectId: { $convert: { input: "$orderId", to: "objectId", onError: null, onNull: null } } },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$orderObjectId"] } } },
        ],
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
          { $project: { passwordHash: 0, tokenVersion: 0 } },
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
          { $project: { passwordHash: 0, tokenVersion: 0 } },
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