import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as userController from "../controllers/userController.js";
import { requireAdmin } from "../middleware/auth.js";

const router = express.Router();

router.get("/me", authenticate, userController.getProfile);
router.put("/me", authenticate, userController.updateProfile);
router.get("/", authenticate, requireAdmin, userController.getAllUsers);
router.patch("/:id/ban", authenticate, requireAdmin, userController.banUser);
router.patch("/:id/promote", authenticate, requireAdmin, userController.promoteToSeller);

export default router;
