import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET must be configured before starting the API.");
}
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "7d";

export const generateToken = (userId, role, tokenVersion = 0) =>
  jwt.sign({ userId, role, tokenVersion }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });

export const verifyToken = (token) =>
  jwt.verify(token, JWT_SECRET);

export const authenticate = asyncHandler(async (req, res, next) => {
  let token = null;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer ")
  ) {
    token = req.headers.authorization.split(" ")[1];
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    return ApiResponse.error(res, "Authentication required", 401);
  }

  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    return ApiResponse.error(res, "Invalid or expired token", 401);
  }

  if (
    !decoded ||
    typeof decoded !== "object" ||
    typeof decoded.userId !== "string" ||
    !/^[0-9a-fA-F]{24}$/.test(decoded.userId)
  ) {
    return ApiResponse.error(res, "Invalid or expired token", 401);
  }

  const db = getDB();
  const user = await db.collection("users").findOne(
    { _id: new ObjectId(decoded.userId) },
    { projection: { passwordHash: 0 } }
  );

  if (!user) {
    return ApiResponse.error(res, "User not found", 401);
  }

  if (user.isBanned) {
    return ApiResponse.error(res, "Account is banned", 403);
  }

  if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
    return ApiResponse.error(res, "Invalid or expired token", 401);
  }

  req.user = {
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
    sellerStatus: user.sellerStatus,
    name: user.name,
    profileImage: user.profileImage,
    phone: user.phone,
    address: user.address,
    businessName: user.businessName,
    businessDescription: user.businessDescription,
    storeId: user.storeId?.toString() || null,
    isBanned: user.isBanned,
  };
  next();
});

export const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return ApiResponse.error(res, "Insufficient permissions", 403);
  }
  next();
};

export const requireSeller = (req, res, next) => {
  if (!req.user || req.user.role !== "seller") {
    return ApiResponse.error(res, "Seller access required", 403);
  }
  if (req.user.sellerStatus !== "approved") {
    return ApiResponse.error(res, "Seller account not approved", 403);
  }
  next();
};

export const requireAdmin = authorize("admin");

export { JWT_SECRET };
