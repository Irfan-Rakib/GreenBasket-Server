import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { getDB } from "../config/db.js";

export const healthCheck = asyncHandler(async (req, res) => {
  await getDB().admin().ping();
  ApiResponse.success(res, { status: "ok", database: "connected", timestamp: new Date().toISOString() }, "Health check passed");
});
