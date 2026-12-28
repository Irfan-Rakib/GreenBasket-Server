import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as userService from "../services/userService.js";
import { requireAdmin, requireSeller } from "../middleware/auth.js";

export const getProfile = asyncHandler(async (req, res) => {
  const user = await userService.getUserById(req.user.userId);
  ApiResponse.success(res, user, "Profile fetched");
});

export const updateProfile = asyncHandler(async (req, res) => {
  const user = await userService.updateProfile(req.user.userId, req.body);
  ApiResponse.success(res, user, "Profile updated");
});

export const getUserById = asyncHandler(async (req, res) => {
  const user = await userService.getUserById(req.params.id);
  ApiResponse.success(res, user, "User fetched");
});

export const getAllUsers = asyncHandler(async (req, res) => {
  const result = await userService.getAllUsers({}, req.query);
  ApiResponse.success(res, result, "Users fetched");
});

export const banUser = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { isBanned } = req.body;
  const user = await userService.banUser(id, isBanned);
  ApiResponse.success(res, user, `User ${isBanned ? "banned" : "unbanned"}`);
});

export const promoteToSeller = asyncHandler(async (req, res) => {
  const user = await userService.promoteToSeller(req.params.id);
  ApiResponse.success(res, user, "User promoted to seller");
});
