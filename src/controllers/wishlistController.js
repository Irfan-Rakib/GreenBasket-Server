import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as wishlistService from "../services/wishlistService.js";

export const addToWishlist = asyncHandler(async (req, res) => {
  const item = await wishlistService.addToWishlist(req.user.userId, req.params.listingId);
  ApiResponse.success(res, item, "Added to wishlist", 201);
});

export const removeFromWishlist = asyncHandler(async (req, res) => {
  await wishlistService.removeFromWishlist(req.user.userId, req.params.listingId);
  ApiResponse.success(res, null, "Removed from wishlist");
});

export const getWishlist = asyncHandler(async (req, res) => {
  const listings = await wishlistService.getWishlist(req.user.userId);
  ApiResponse.success(res, listings, "Wishlist fetched");
});

export const isInWishlist = asyncHandler(async (req, res) => {
  const exists = await wishlistService.isInWishlist(req.user.userId, req.params.listingId);
  ApiResponse.success(res, { inWishlist: exists }, "Wishlist status fetched");
});
