import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as sellerAppService from "../services/sellerApplicationService.js";

export const applyToSeller = asyncHandler(async (req, res) => {
  const app = await sellerAppService.createSellerApplication(req.user.userId, req.body);
  ApiResponse.success(res, app, "Seller application submitted", 201);
});

export const getMyApplication = asyncHandler(async (req, res) => {
  const app = await sellerAppService.getApplicationByUserId(req.user.userId);
  ApiResponse.success(res, app, "Application fetched");
});

export const getAllApplications = asyncHandler(async (req, res) => {
  const result = await sellerAppService.getSellerApplications({}, req.query);
  ApiResponse.success(res, result, "Applications fetched");
});

export const reviewApplication = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const app = await sellerAppService.reviewApplication(id, status, req.user.userId);
  ApiResponse.success(res, app, `Application ${status}`);
});
