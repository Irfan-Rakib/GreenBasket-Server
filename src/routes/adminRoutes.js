import express from "express";
import { authenticate, requireAdmin } from "../middleware/auth.js";
import * as userController from "../controllers/userController.js";
import * as listingController from "../controllers/listingController.js";
import * as orderController from "../controllers/orderController.js";
import * as sellerAppController from "../controllers/sellerApplicationController.js";
import * as reviewController from "../controllers/reviewController.js";
import * as paymentController from "../controllers/paymentController.js";

const router = express.Router();

router.get("/users", authenticate, requireAdmin, userController.getAllUsers);
router.get("/users/:id", authenticate, requireAdmin, userController.getUserById);
router.patch("/users/:id/ban", authenticate, requireAdmin, userController.banUser);
router.patch("/users/:id/promote", authenticate, requireAdmin, userController.promoteToSeller);
router.get("/sellers", authenticate, requireAdmin, userController.getAllUsers);
router.get("/listings", authenticate, requireAdmin, listingController.getAdminListings);
router.patch("/listings/:id", authenticate, requireAdmin, listingController.adminUpdateListing);
router.get("/orders", authenticate, requireAdmin, orderController.getAllOrders);
router.get("/applications", authenticate, requireAdmin, sellerAppController.getAllApplications);
router.patch("/applications/:id", authenticate, requireAdmin, sellerAppController.reviewApplication);
router.get("/reviews", authenticate, requireAdmin, reviewController.getAllReviews);
router.delete("/reviews/:id", authenticate, requireAdmin, reviewController.deleteReview);
router.get("/transactions", authenticate, requireAdmin, paymentController.getAllPayments);

export default router;
