import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as paymentController from "../controllers/paymentController.js";

const router = express.Router();

router.post("/checkout", authenticate, paymentController.createCheckout);
router.post("/verify", authenticate, paymentController.verifyPayment);
router.get("/status/:sessionId", authenticate, paymentController.getPaymentStatus);

export default router;
