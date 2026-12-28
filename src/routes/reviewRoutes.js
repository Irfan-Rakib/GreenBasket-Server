import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as reviewController from "../controllers/reviewController.js";

const router = express.Router();

router.post("/orders/:orderId", authenticate, reviewController.createReview);
router.get("/seller/:sellerId", reviewController.getSellerReviews);
router.get("/listing/:listingId", reviewController.getListingReviews);
router.get("/user/:userId", reviewController.getUserReviews);
router.delete("/:id", authenticate, reviewController.deleteReview);

export default router;
