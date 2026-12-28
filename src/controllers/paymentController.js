import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as paymentService from "../services/paymentService.js";

export const createCheckout = asyncHandler(async (req, res) => {
  const { orderId } = req.body;
  const { sessionId, url, paymentId } = await paymentService.createPaymentIntent(orderId, 0);
  ApiResponse.success(res, { sessionId, url, paymentId }, "Checkout session created", 201);
});

export const verifyPayment = asyncHandler(async (req, res) => {
  const { sessionId } = req.body;
  const result = await paymentService.verifyPayment(sessionId, req.user.userId);
  ApiResponse.success(res, result, "Payment verified");
});

export const getPaymentStatus = asyncHandler(async (req, res) => {
  const { sessionId } = req.params;
  const result = await paymentService.getPaymentStatus(sessionId);
  ApiResponse.success(res, result, "Payment status fetched");
});
