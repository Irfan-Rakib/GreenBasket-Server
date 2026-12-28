import app from "./src/app.js";
import { connectDB } from "./src/config/db.js";
import * as categoryService from "./src/services/categoryService.js";

let initialization;

const initialize = () => {
  if (!initialization) {
    initialization = connectDB()
      .then(() => categoryService.seedDefaultCategories())
      .catch((err) => {
        initialization = null;
        throw err;
      });
  }
  return initialization;
};

export default async function handler(req, res) {
  try {
    await initialize();
    return app(req, res);
  } catch (err) {
    console.error("Serverless API initialization failed:", err.message);
    return res.status(500).json({ success: false, message: "Database connection failed" });
  }
}