import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as listingService from "../services/listingService.js";
import { requireSeller } from "../middleware/auth.js";

export const createListing = asyncHandler(async (req, res) => {
  const listing = await listingService.createListing(req.user.userId, req.body);
  ApiResponse.success(res, listing, "Listing created", 201);
});

export const getListings = asyncHandler(async (req, res) => {
  const result = await listingService.getListings({}, req.query);
  ApiResponse.success(res, result, "Listings fetched");
});

export const getListing = asyncHandler(async (req, res) => {
  await listingService.incrementViews(req.params.id);
  const listing = await listingService.getListingById(req.params.id);
  ApiResponse.success(res, listing, "Listing fetched");
});

export const getMyListings = asyncHandler(async (req, res) => {
  const result = await listingService.getMyListings(req.user.userId, req.query);
  ApiResponse.success(res, result, "My listings fetched");
});

export const updateListing = asyncHandler(async (req, res) => {
  const listing = await listingService.updateListing(req.params.id, req.user.userId, req.body);
  ApiResponse.success(res, listing, "Listing updated");
});

export const deleteListing = asyncHandler(async (req, res) => {
  await listingService.deleteListing(req.params.id, req.user.userId);
  ApiResponse.success(res, null, "Listing deleted");
});

export const adminUpdateListing = asyncHandler(async (req, res) => {
  const listing = await listingService.adminUpdateListingStatus(req.params.id, req.body.status, req.body.isFeatured);
  ApiResponse.success(res, listing, "Listing updated");
});
