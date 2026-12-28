import express from "express";
import { authenticate, authorize, requireAdmin, requireSeller } from "../middleware/auth.js";
import * as orderController from "../controllers/orderController.js";

const router = express.Router();

router.post("/", authenticate, authorize("user"), orderController.createOrder);
router.get("/", authenticate, orderController.getMyOrders);
router.get("/seller", authenticate, requireSeller, orderController.getSellerOrders);
router.get("/all", authenticate, requireAdmin, orderController.getAllOrders);
router.get("/:id", authenticate, orderController.getOrder);
router.patch("/:id/status", authenticate, orderController.updateOrderStatus);
router.patch("/:id/deliver", authenticate, orderController.markDelivered);
router.patch("/:id/ship", authenticate, orderController.markShipped);

export default router;
