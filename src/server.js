import app from "./app.js";
import { connectDB } from "./config/db.js";
import * as categoryService from "./services/categoryService.js";

const PORT = process.env.PORT || 8000;

const start = async () => {
  try {
    await connectDB();
    await categoryService.seedDefaultCategories();
    app.listen(PORT, () => {
      console.log(`GreenBasket server running on port ${PORT}`);
    });
  } catch (err) {
    console.error("Failed to start server:", err.message);
    process.exit(1);
  }
};

start();
