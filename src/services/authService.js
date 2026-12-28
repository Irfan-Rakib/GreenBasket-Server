import bcrypt from "bcryptjs";
import { generateToken } from "../middleware/auth.js";
import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const saltRounds = 10;

export const registerUser = async (data) => {
  const db = getDB();
  const { name, email, password, role, profileImage } = data;

  const existing = await db.collection("users").findOne({ email });
  if (existing) throw Object.assign(new Error("Email already registered"), { statusCode: 409 });

  const passwordHash = await bcrypt.hash(password, saltRounds);

  const sellerStatus = role === "seller" ? "pending" : undefined;
  const isBanned = false;

  const userDoc = {
    name,
    email,
    passwordHash,
    profileImage: profileImage || null,
    phone: null,
    address: null,
    role,
    sellerStatus: role === "seller" ? "pending" : null,
    businessName: null,
    businessDescription: null,
    isBanned,
    wishlist: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await db.collection("users").insertOne(userDoc);
  const user = { ...userDoc, _id: result.insertedId };

  const token = generateToken(user._id.toString(), user.role);
  return { user, token };
};

export const loginUser = async (email, password) => {
  const db = getDB();
  const user = await db.collection("users").findOne({ email });
  if (!user) throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });

  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });

  if (user.isBanned) throw Object.assign(new Error("Account is banned"), { statusCode: 403 });

  const token = generateToken(user._id.toString(), user.role);
  return {
    user: {
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      sellerStatus: user.sellerStatus,
      name: user.name,
    },
    token,
  };
};

export const getUserById = async (userId) => {
  const db = getDB();
  const user = await db.collection("users").findOne({ _id: new ObjectId(userId) });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return user;
};

export const updateProfile = async (userId, updates) => {
  const db = getDB();
  const allowed = ["name", "phone", "address", "profileImage"];
  const set = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) set[key] = updates[key];
  }
  set.updatedAt = new Date();

  const result = await db.collection("users").findOneAndUpdate(
    { _id: new ObjectId(userId) },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  if (!result.value) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return result.value;
};

export const banUser = async (userId, isBanned) => {
  const db = getDB();
  const result = await db.collection("users").findOneAndUpdate(
    { _id: new ObjectId(userId) },
    { $set: { isBanned, updatedAt: new Date() } },
    { returnDocument: "after", includeResultMetadata: true }
  );
  if (!result.value) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  return result.value;
};

export const getAllUsers = async (filter = {}, options = {}) => {
  const db = getDB();
  const { page = 1, limit = 20, search } = options;
  const query = { ...filter };
  if (search) {
    query.$or = [
      { name: { $regex: search, $options: "i" } },
      { email: { $regex: search, $options: "i" } },
    ];
  }
  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    db.collection("users").find(query).skip(skip).limit(limit).toArray(),
    db.collection("users").countDocuments(query),
  ]);
  return { users, total, page, limit, totalPages: Math.ceil(total / limit) };
};
