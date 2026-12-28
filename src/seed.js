import { connectDB } from "./config/db.js";
import bcrypt from "bcryptjs";

const seed = async () => {
  try {
    await connectDB();
    const db = require("./config/db.js").getDB();

    const hash = await bcrypt.hash("Admin@123", 10);
    const admin = await db.collection("users").findOneAndUpdate(
      { email: "admin@greenbasket.com" },
      {
        $set: {
          name: "Admin User",
          email: "admin@greenbasket.com",
          passwordHash: hash,
          role: "admin",
          sellerStatus: null,
          isBanned: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    const buyerHash = await bcrypt.hash("Buyer@123", 10);
    await db.collection("users").findOneAndUpdate(
      { email: "buyer@greenbasket.com" },
      {
        $set: {
          name: "Buyer User",
          email: "buyer@greenbasket.com",
          passwordHash: buyerHash,
          role: "user",
          sellerStatus: null,
          isBanned: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    const sellerHash = await bcrypt.hash("Seller@123", 10);
    await db.collection("users").findOneAndUpdate(
      { email: "seller@greenbasket.com" },
      {
        $set: {
          name: "Seller User",
          email: "seller@greenbasket.com",
          passwordHash: sellerHash,
          role: "seller",
          sellerStatus: "approved",
          isBanned: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    console.log("Seed completed:");
    console.log("  admin@greenbasket.com / Admin@123");
    console.log("  buyer@greenbasket.com / Buyer@123");
    console.log("  seller@greenbasket.com / Seller@123");
    process.exit(0);
  } catch (err) {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
};

seed();
