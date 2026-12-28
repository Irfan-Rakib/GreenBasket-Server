import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as authService from "../services/authService.js";

export const register = asyncHandler(async (req, res) => {
  const { user, token } = await authService.registerUser(req.body);
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 });
  ApiResponse.success(res, { user, token }, "Registration successful", 201);
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const { user, token } = await authService.loginUser(email, password);
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 });
  ApiResponse.success(res, { user, token }, "Login successful");
});

export const requestPasswordReset = asyncHandler(async (req, res) => {
  await authService.requestPasswordReset(req.body?.email);
  ApiResponse.success(res, null, "If an account matches this email, a password reset link will be sent shortly.", 202);
});

export const resetPassword = asyncHandler(async (req, res) => {
  await authService.resetPassword(req.body?.token, req.body?.password);
  ApiResponse.success(res, null, "Password reset successful. Sign in with your new password.");
});

export const googleLogin = asyncHandler(async (req, res) => {
  const { idToken } = req.body;
  const { user, token } = await authService.googleLoginUser(idToken);
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 });
  ApiResponse.success(res, { user, token }, "Google login successful");
});

export const me = asyncHandler(async (req, res) => {
  ApiResponse.success(res, req.user, "Current user");
});

export const logout = asyncHandler(async (req, res) => {
  res.clearCookie("token", { httpOnly: true, sameSite: "lax" });
  ApiResponse.success(res, null, "Logged out");
});
