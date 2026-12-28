import { MongoClient } from "mongodb";
import "dotenv/config";

const uri = process.env.MONGODB_URI || "mongodb://localhost:27017";
const dbName = process.env.MONGODB_DB_NAME || "greenbasket";

let client;
let db;

export const connectDB = async () => {
  if (db) return db;
  client = new MongoClient(uri);
  await client.connect();
  db = client.db(dbName);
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
