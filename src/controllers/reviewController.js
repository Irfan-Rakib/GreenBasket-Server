import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as reviewService from "../services/reviewService.js";

export const createReview = asyncHandler(async (req, res) => {
  const review = await reviewService.createReview(req.params.orderId, req.user.userId, req.body);
  ApiResponse.success(res, review, "Review created", 201);
});

export const getSellerReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewService.getReviewsForSeller(req.params.sellerId);
  ApiResponse.success(res, reviews, "Seller reviews fetched");
});

export const getListingReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewService.getReviewsForListing(req.params.listingId);
  ApiResponse.success(res, reviews, "Listing reviews fetched");
});

export const getAllReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewService.getAllReviews();
  ApiResponse.success(res, reviews, "Reviews fetched");
});

export const getUserReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewService.getReviewsForUser(req.params.userId);
  ApiResponse.success(res, reviews, "User reviews fetched");
});

export const deleteReview = asyncHandler(async (req, res) => {
  await reviewService.deleteReview(req.params.id, req.user.userId, req.user.role === "admin");
  ApiResponse.success(res, null, "Review deleted");
});
