import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as orderService from "../services/orderService.js";

export const createOrder = asyncHandler(async (req, res) => {
  const { shippingAddress, paymentMethod } = req.body;
  const order = await orderService.createOrder(req.user.userId, shippingAddress, paymentMethod);
  ApiResponse.success(res, order, "Order created", 201);
});

export const getOrder = asyncHandler(async (req, res) => {
  const order = await orderService.getOrderById(req.params.id, req.user);
  ApiResponse.success(res, order, "Order fetched");
});

export const getMyOrders = asyncHandler(async (req, res) => {
  const result = await orderService.getOrders({ buyerId: req.user.userId }, req.query);
  ApiResponse.success(res, result, "Orders fetched");
});

export const getSellerOrders = asyncHandler(async (req, res) => {
  const result = await orderService.getOrders({ sellerId: req.user.userId }, req.query);
  ApiResponse.success(res, result, "Seller orders fetched");
});

export const getAllOrders = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.listingId) filter.listingId = req.query.listingId;
  const result = await orderService.getOrders(filter, {
    ...req.query,
    search: req.query.search,
  });
  ApiResponse.success(res, result, "All orders fetched");
});

export const updateOrderStatus = asyncHandler(async (req, res) => {
  const { status } = req.body;
  const order = await orderService.updateOrderStatus(
    req.params.id,
    status,
    req.user.userId,
    req.user.role,
    req.user.storeId
  );
  ApiResponse.success(res, order, "Order status updated");
});

export const markDelivered = asyncHandler(async (req, res) => {
  const order = await orderService.markDelivered(req.params.id, req.user.userId);
  ApiResponse.success(res, order, "Order marked delivered");
});

export const markShipped = asyncHandler(async (req, res) => {
  const order = await orderService.markShipped(req.params.id, req.user.userId, req.user.storeId);
  ApiResponse.success(res, order, "Order marked shipped");
});
