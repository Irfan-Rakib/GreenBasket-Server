import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as wishlistController from "../controllers/wishlistController.js";

const router = express.Router();

router.get("/", authenticate, wishlistController.getWishlist);
router.post("/:listingId", authenticate, wishlistController.addToWishlist);
router.delete("/:listingId", authenticate, wishlistController.removeFromWishlist);
router.get("/:listingId/check", authenticate, wishlistController.isInWishlist);

export default router;
