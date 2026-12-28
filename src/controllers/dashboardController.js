import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as dashboardService from "../services/dashboardService.js";
import { requireAdmin, requireSeller } from "../middleware/auth.js";

export const getAdminStats = asyncHandler(async (req, res) => {
  const stats = await dashboardService.getAdminStats();
  ApiResponse.success(res, stats, "Admin stats fetched");
});

export const getSellerStats = asyncHandler(async (req, res) => {
  const stats = await dashboardService.getSellerStats(req.user.userId);
  ApiResponse.success(res, stats, "Seller stats fetched");
});

export const getBuyerStats = asyncHandler(async (req, res) => {
  const stats = await dashboardService.getBuyerStats(req.user.userId);
  ApiResponse.success(res, stats, "Buyer stats fetched");
});

export const getAllUsersAdmin = asyncHandler(async (req, res) => {
  const result = await dashboardService.getAdminStats();
  ApiResponse.success(res, result, "Users fetched");
});
