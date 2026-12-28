import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const healthCheck = asyncHandler(async (req, res) => {
  ApiResponse.success(res, { status: "ok", timestamp: new Date().toISOString() }, "Health check passed");
});
