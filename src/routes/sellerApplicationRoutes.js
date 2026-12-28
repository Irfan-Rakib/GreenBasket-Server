import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as sellerAppController from "../controllers/sellerApplicationController.js";
import { requireAdmin } from "../middleware/auth.js";

const router = express.Router();

router.post("/apply", authenticate, sellerAppController.applyToSeller);
router.get("/me", authenticate, sellerAppController.getMyApplication);
router.get("/", authenticate, requireAdmin, sellerAppController.getAllApplications);
router.patch("/:id/review", authenticate, requireAdmin, sellerAppController.reviewApplication);

export default router;
