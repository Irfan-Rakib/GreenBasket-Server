import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as cartService from "../services/cartService.js";

export const getCart = asyncHandler(async (req, res) => {
  const cart = await cartService.getCart(req.user.userId);
  ApiResponse.success(res, cart, "Cart fetched");
});

export const addItem = asyncHandler(async (req, res) => {
  const cart = await cartService.addCartItem(req.user.userId, req.body.productId, req.body.quantity);
  ApiResponse.success(res, cart, "Product added to cart");
});

export const updateItem = asyncHandler(async (req, res) => {
  const cart = await cartService.updateCartItem(req.user.userId, req.params.productId, req.body.quantity);
  ApiResponse.success(res, cart, "Cart updated");
});

export const removeItem = asyncHandler(async (req, res) => {
  const cart = await cartService.removeCartItem(req.user.userId, req.params.productId);
  ApiResponse.success(res, cart, "Product removed from cart");
});

export const clearCart = asyncHandler(async (req, res) => {
  await cartService.clearCart(req.user.userId);
  ApiResponse.success(res, null, "Cart cleared");
});
