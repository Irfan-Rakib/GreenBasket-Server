import { MongoClient } from "mongodb";
import "dotenv/config";
import * as User from "../models/User.js";
import * as Category from "../models/Category.js";
import * as Listing from "../models/Listing.js";
import * as Order from "../models/Order.js";
import * as Payment from "../models/Payment.js";
import * as Review from "../models/Review.js";
import * as SellerApplication from "../models/SellerApplication.js";
import * as Wishlist from "../models/Wishlist.js";
import * as Notification from "../models/Notification.js";
import * as Store from "../models/Store.js";
import * as Cart from "../models/Cart.js";
import * as PasswordResetRequest from "../models/PasswordResetRequest.js";

const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017";
const dbName = process.env.MONGODB_DB_NAME || process.env.MONGODB_DATABASE || "greenbasket";

let client;
let db;

export const connectDB = async () => {
  if (db) return db;
  client = new MongoClient(uri);
  await client.connect();
  db = client.db(dbName);

  const models = [User, Category, Listing, Order, Payment, Review, SellerApplication, Wishlist, Notification, Store, Cart, PasswordResetRequest];
  await Promise.all(models.map((model) => model.createIndexes(db).catch((err) => {
    console.warn(`Index creation failed for ${model.collectionName}:`, err.message);
  })));

  console.log("Connected to MongoDB");
  return db;
};

export const getDB = () => {
  if (!db) throw new Error("Database not connected. Call connectDB first.");
  return db;
};

export const closeDB = async () => {
  if (client) await client.close();
  client = null;
  db = null;
};
