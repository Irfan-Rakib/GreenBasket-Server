import { getDB } from "../config/db.js";

export const submitContact = async (data) => {
  const db = getDB();
  const { name, email, subject, message } = data;
  if (!name || !email || !message) {
    throw Object.assign(new Error("Name, email and message are required"), { statusCode: 400 });
  }
  const doc = {
    name: String(name).trim(),
    email: String(email).trim(),
    subject: subject ? String(subject).trim() : "",
    message: String(message).trim(),
    createdAt: new Date(),
  };
  const result = await db.collection("contactMessages").insertOne(doc);
  return { ...doc, _id: result.insertedId };
};

export const subscribeNewsletter = async (email) => {
  const db = getDB();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    throw Object.assign(new Error("A valid email is required"), { statusCode: 400 });
  }
  const existing = await db.collection("newsletterSubscribers").findOne({ email: String(email).trim().toLowerCase() });
  if (existing) throw Object.assign(new Error("Already subscribed"), { statusCode: 409 });
  const result = await db.collection("newsletterSubscribers").insertOne({
    email: String(email).trim().toLowerCase(),
    subscribedAt: new Date(),
  });
  return { _id: result.insertedId, email: String(email).trim().toLowerCase() };
};