import express from "express";
import { authenticate } from "../middleware/auth.js";
import * as aiController from "../controllers/aiController.js";

const router = express.Router();

router.get("/recommendations", authenticate, aiController.getAIRecommendations);
router.post("/chat", authenticate, aiController.chat);

export default router;
