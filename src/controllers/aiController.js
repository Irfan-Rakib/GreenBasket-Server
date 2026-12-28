import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as aiService from "../services/aiService.js";

export const getAIRecommendations = asyncHandler(async (req, res) => {
  const { q } = req.query;
  if (!q) {
    return ApiResponse.error(res, "Query is required", 400);
  }
  const listings = await aiService.getAIRecommendations(q);
  const { reply } = await aiService.callGemini(q, listings);
  ApiResponse.success(res, { reply, listings }, "AI recommendations fetched");
});
