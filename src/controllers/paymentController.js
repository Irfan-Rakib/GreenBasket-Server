import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as paymentService from "../services/paymentService.js";

export const createCheckout = asyncHandler(async (req, res) => {
  const { orderId } = req.body;
  const result = await paymentService.createCheckoutSession(orderId, req.user.userId);
  ApiResponse.success(res, result, "Checkout session created", 201);
});

export const verifyPayment = asyncHandler(async (req, res) => {
  const { sessionId } = req.body;
  if (!sessionId) {
    return ApiResponse.error(res, "sessionId is required", 400);
  }
  const result = await paymentService.verifyPayment(sessionId, req.user.userId);
  ApiResponse.success(res, result, "Payment verified");
});

export const cancelCheckout = asyncHandler(async (req, res) => {
  const { orderId } = req.body;
  const order = await paymentService.cancelCheckoutSession(orderId, req.user.userId);
  ApiResponse.success(res, order, "Checkout cancelled");
});

export const getAllPayments = asyncHandler(async (req, res) => {
  const payments = await paymentService.getAllPayments();
  ApiResponse.success(res, payments, "Payments fetched");
});

export const getPaymentStatus = asyncHandler(async (req, res) => {
  const result = await paymentService.getPaymentStatus(req.params.sessionId, req.user);
  ApiResponse.success(res, result, "Payment status fetched");
});
