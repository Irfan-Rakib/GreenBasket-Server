import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as authService from "../services/authService.js";

export const register = asyncHandler(async (req, res) => {
  const { user, token } = await authService.registerUser(req.body);
  ApiResponse.success(res, { user, token }, "Registration successful", 201);
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const { user, token } = await authService.loginUser(email, password);
  ApiResponse.success(res, { user, token }, "Login successful");
});

export const me = asyncHandler(async (req, res) => {
  ApiResponse.success(res, req.user, "Current user");
});

export const logout = asyncHandler(async (req, res) => {
  ApiResponse.success(res, null, "Logged out");
});
