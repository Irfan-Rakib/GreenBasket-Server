import express from "express";
import { authenticate, requireAdmin } from "../middleware/auth.js";
import * as userController from "../controllers/userController.js";
import * as listingController from "../controllers/listingController.js";
import * as orderController from "../controllers/orderController.js";

const router = express.Router();

router.get("/users", authenticate, requireAdmin, userController.getAllUsers);
router.patch("/users/:id/ban", authenticate, requireAdmin, userController.banUser);
router.patch("/users/:id/promote", authenticate, requireAdmin, userController.promoteToSeller);
router.get("/listings", authenticate, requireAdmin, listingController.getListings);
router.patch("/listings/:id", authenticate, requireAdmin, listingController.adminUpdateListing);
router.get("/orders", authenticate, requireAdmin, orderController.getAllOrders);

export default router;
