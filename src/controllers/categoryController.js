import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import * as categoryService from "../services/categoryService.js";

export const createCategory = asyncHandler(async (req, res) => {
  const category = await categoryService.createCategory(req.body);
  ApiResponse.success(res, category, "Category created", 201);
});

export const getCategories = asyncHandler(async (req, res) => {
  const categories = await categoryService.getCategories(true);
  ApiResponse.success(res, categories, "Categories fetched");
});

export const getAllCategories = asyncHandler(async (req, res) => {
  const categories = await categoryService.getCategories(false);
  ApiResponse.success(res, categories, "Categories fetched");
});

export const getCategory = asyncHandler(async (req, res) => {
  const category = await categoryService.getCategoryById(req.params.id);
  ApiResponse.success(res, category, "Category fetched");
});

export const updateCategory = asyncHandler(async (req, res) => {
  const category = await categoryService.updateCategory(req.params.id, req.body);
  ApiResponse.success(res, category, "Category updated");
});

export const deleteCategory = asyncHandler(async (req, res) => {
  await categoryService.deleteCategory(req.params.id);
  ApiResponse.success(res, null, "Category deleted");
});
