import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

export const createPaymentIntent = async (orderId, amount) => {
  const db = getDB();
  const order = await db.collection("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  const existing = await db.collection("payments").findOne({ orderId: order._id.toString() });
  if (existing && existing.status === "paid") {
    throw Object.assign(new Error("Order already paid"), { statusCode: 400 });
  }

  const session = await stripe.checkout.sessions.create({
    payment_method_types: ["card"],
    line_items: [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: `GreenBasket Order #${order._id}`,
          },
          unit_amount: Math.round(amount * 100),
        },
        quantity: 1,
      },
    ],
    mode: "payment",
    success_url: `${process.env.FRONTEND_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${process.env.FRONTEND_URL}/payment/cancel`,
    metadata: {
      orderId: order._id.toString(),
      listingId: order.listingId.toString(),
      buyerId: order.buyerId.toString(),
      sellerId: order.sellerId.toString(),
      buyerEmail: order.buyerEmail || "",
      productTitle: "GreenBasket Order",
      amount: String(amount),
      currency: "usd",
    },
    client_reference_id: order._id.toString(),
  });

  const paymentDoc = {
    orderId: order._id.toString(),
    transactionId: session.id,
    amount,
    method: "stripe",
    status: "pending",
    gatewayResponse: null,
    createdAt: new Date(),
  };

  await db.collection("payments").insertOne(paymentDoc);

  return { sessionId: session.id, url: session.url, paymentId: paymentDoc._id.toString() };
};

export const verifyPayment = async (sessionId, userId) => {
  const db = getDB();
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (!session) throw Object.assign(new Error("Stripe session not found"), { statusCode: 404 });

  const payment = await db.collection("payments").findOne({ transactionId: sessionId });
  if (!payment) throw Object.assign(new Error("Payment record not found"), { statusCode: 404 });

  if (payment.status === "paid") {
    return { payment, alreadyProcessed: true };
  }

  const order = await db.collection("orders").findOne({ _id: new ObjectId(payment.orderId) });
  if (!order) throw Object.assign(new Error("Order not found"), { statusCode: 404 });

  if (order.buyerId.toString() !== userId.toString()) {
    throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
  }

  const amountMatches = session.amount_total === Math.round(payment.amount * 100);
  const currencyMatches = session.currency === "usd";
  const paid = session.payment_status === "paid";

  if (!paid || !amountMatches || !currencyMatches) {
    await db.collection("payments").updateOne(
      { _id: payment._id },
      { $set: { status: "failed", gatewayResponse: session.status, updatedAt: new Date() } }
    );
    await db.collection("orders").updateOne(
      { _id: order._id },
      { $set: { paymentStatus: "failed", status: "cancelled", updatedAt: new Date() } }
    );
    throw Object.assign(new Error("Payment verification failed"), { statusCode: 400 });
  }

  const update = {
    status: "paid",
    gatewayResponse: session,
    updatedAt: new Date(),
  };
  await db.collection("payments").updateOne({ _id: payment._id }, { $set: update });

  await db.collection("orders").updateOne(
    { _id: order._id },
    { $set: { paymentStatus: "paid", status: "confirmed", updatedAt: new Date() } }
  );

  return { payment: { ...payment, ...update }, order, alreadyProcessed: false };
};

export const getPaymentStatus = async (sessionId) => {
  const db = getDB();
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const payment = await db.collection("payments").findOne({ transactionId: sessionId });
  return { session, payment };
};
