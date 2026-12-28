import express from "express";
import { authenticate, requireAdmin } from "../middleware/auth.js";
import * as storeController from "../controllers/storeController.js";

const router = express.Router();

router.get("/", storeController.getStores);
router.get("/mine", authenticate, storeController.getMyStore);
router.get("/all", authenticate, requireAdmin, storeController.getAllStores);
router.get("/managers/available", authenticate, requireAdmin, storeController.getManagers);
router.post("/", authenticate, requireAdmin, storeController.createStore);
router.get("/:id", storeController.getStore);
router.patch("/:id", authenticate, storeController.updateStore);

export default router;
