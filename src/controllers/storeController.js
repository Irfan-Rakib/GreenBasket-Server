import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as storeService from "../services/storeService.js";

export const getStores = asyncHandler(async (_req, res) => {
  const stores = await storeService.getStores();
  ApiResponse.success(res, stores, "Stores fetched");
});

export const getAllStores = asyncHandler(async (_req, res) => {
  const stores = await storeService.getStores({ includeInactive: true });
  ApiResponse.success(res, stores, "All stores fetched");
});

export const getStore = asyncHandler(async (req, res) => {
  const store = await storeService.getStoreById(req.params.id);
  ApiResponse.success(res, store, "Store fetched");
});

export const getMyStore = asyncHandler(async (req, res) => {
  const store = await storeService.getMyStore(req.user.userId);
  ApiResponse.success(res, store, "Store fetched");
});

export const getManagers = asyncHandler(async (_req, res) => {
  const managers = await storeService.getAvailableManagers();
  ApiResponse.success(res, managers, "Available managers fetched");
});

export const createStore = asyncHandler(async (req, res) => {
  const store = await storeService.createStore(req.body);
  ApiResponse.success(res, store, "Store created", 201);
});

export const updateStore = asyncHandler(async (req, res) => {
  const store = await storeService.updateStore(
    req.params.id,
    req.user.userId,
    req.body,
    req.user.role === "admin"
  );
  ApiResponse.success(res, store, "Store updated");
});
