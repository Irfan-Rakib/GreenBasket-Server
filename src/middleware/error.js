import { ApiResponse } from "../utils/ApiResponse.js";

export const errorHandler = (err, req, res, next) => {
  console.error("Error:", err.message);
  if (err.stack) console.error(err.stack);

  if (err.name === "ValidationError") {
    return ApiResponse.error(res, err.message, 400);
  }
  if (err.name === "CastError") {
    return ApiResponse.error(res, "Invalid resource ID", 400);
  }
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || "field";
    return ApiResponse.error(res, `${field} already exists`, 409);
  }

  return ApiResponse.error(
    res,
    process.env.NODE_ENV === "development" ? err.message : "Internal server error",
    err.statusCode || 500
  );
};

export const notFoundHandler = (req, res) => {
  ApiResponse.error(res, `Route ${req.originalUrl} not found`, 404);
};
