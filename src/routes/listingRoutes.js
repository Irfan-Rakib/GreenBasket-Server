import express from "express";
import { authenticate, requireSeller } from "../middleware/auth.js";
import * as listingController from "../controllers/listingController.js";

const router = express.Router();

router.get("/", listingController.getListings);
router.get("/my", authenticate, requireSeller, listingController.getMyListings);
router.post("/", authenticate, requireSeller, listingController.createListing);
router.get("/:id", listingController.getListing);
router.put("/:id", authenticate, requireSeller, listingController.updateListing);
router.delete("/:id", authenticate, requireSeller, listingController.deleteListing);

export default router;
