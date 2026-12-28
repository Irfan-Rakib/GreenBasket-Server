import express from "express";
import { authenticate, requireAdmin } from "../middleware/auth.js";
import * as categoryController from "../controllers/categoryController.js";

const router = express.Router();

router.get("/", categoryController.getCategories);
router.get("/all", authenticate, requireAdmin, categoryController.getAllCategories);
router.post("/", authenticate, requireAdmin, categoryController.createCategory);
router.get("/:id", categoryController.getCategory);
router.put("/:id", authenticate, requireAdmin, categoryController.updateCategory);
router.patch("/:id", authenticate, requireAdmin, categoryController.updateCategory);
router.delete("/:id", authenticate, requireAdmin, categoryController.deleteCategory);

export default router;
