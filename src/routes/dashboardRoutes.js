import express from "express";
import { authenticate, requireAdmin, requireSeller } from "../middleware/auth.js";
import * as dashboardController from "../controllers/dashboardController.js";

const router = express.Router();

router.get("/admin/stats", authenticate, requireAdmin, dashboardController.getAdminStats);
router.get("/seller/stats", authenticate, requireSeller, dashboardController.getSellerStats);
router.get("/buyer/stats", authenticate, dashboardController.getBuyerStats);

export default router;
