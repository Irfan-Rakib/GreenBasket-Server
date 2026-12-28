import bcrypt from "bcryptjs";
import { createHash, createHmac, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { generateToken, JWT_SECRET } from "../middleware/auth.js";
import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import { resolveProfileImage } from "./imageService.js";
import { collectionName as passwordResetCollection } from "../models/PasswordResetRequest.js";

const saltRounds = 10;
const passwordResetLifetimeMs = 30 * 60 * 1000;
const passwordResetCooldownMs = 60 * 1000;
const validPassword = (password) =>
  typeof password === "string" && password.length >= 6 && /[A-Z]/.test(password) && /[a-z]/.test(password);

const passwordResetMailConfig = () => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, FRONTEND_URL } = process.env;
  const port = Number(SMTP_PORT || 587);
  const secureSetting = process.env.SMTP_SECURE?.toLowerCase();
  if (
    !SMTP_HOST
    || !SMTP_FROM
    || !FRONTEND_URL
    || !Number.isInteger(port)
    || port < 1
    || port > 65535
    || (Boolean(SMTP_USER) !== Boolean(SMTP_PASSWORD))
    || (secureSetting && !["true", "false"].includes(secureSetting))
  ) {
    throw Object.assign(new Error("Password reset email service is not configured"), { statusCode: 503 });
  }

  let frontendUrl;
  try {
    frontendUrl = new URL(FRONTEND_URL);
  } catch {
    throw Object.assign(new Error("Password reset email service is not configured"), { statusCode: 503 });
  }
  if (
    !["http:", "https:"].includes(frontendUrl.protocol)
    || (process.env.NODE_ENV === "production" && frontendUrl.protocol !== "https:")
  ) {
    throw Object.assign(new Error("Password reset email service is not configured"), { statusCode: 503 });
  }

  return {
    host: SMTP_HOST,
    port,
    secure: secureSetting ? secureSetting === "true" : port === 465,
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined,
    from: SMTP_FROM,
    resetPageUrl: new URL("/reset-password", frontendUrl),
  };
};

export const registerUser = async (data) => {
  const db = getDB();
  const { name, email, password, role, profileImage } = data;

  if (!name || String(name).trim().length < 2) {
    throw Object.assign(new Error("Name must be at least 2 characters"), { statusCode: 400 });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
    throw Object.assign(new Error("Valid email is required"), { statusCode: 400 });
  }
  if (!validPassword(password)) {
    throw Object.assign(
      new Error("Password must be at least 6 characters and contain one uppercase and one lowercase letter"),
      { statusCode: 400 }
    );
  }
  if (!["user", "seller"].includes(role)) {
    throw Object.assign(new Error("Role must be user or seller"), { statusCode: 400 });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = await db.collection("users").findOne({ email: normalizedEmail });
  if (existing) throw Object.assign(new Error("Email already registered"), { statusCode: 409 });

  const passwordHash = await bcrypt.hash(password, saltRounds);

  const normalizedProfileImage = await resolveProfileImage(profileImage);
  const isBanned = false;

  const userDoc = {
    name,
    email: normalizedEmail,
    passwordHash,
    tokenVersion: 0,
    profileImage: normalizedProfileImage || null,
    phone: null,
    address: null,
    role: "user",
    sellerStatus: null,
    businessName: null,
    businessDescription: null,
    isBanned,
    wishlist: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await db.collection("users").insertOne(userDoc);
  const { passwordHash: _passwordHash, tokenVersion: _tokenVersion, ...safeUser } = userDoc;
  const user = { ...safeUser, userId: result.insertedId.toString(), _id: result.insertedId };

  const token = generateToken(user._id.toString(), user.role, userDoc.tokenVersion);
  return { user, token };
};

export const loginUser = async (email, password) => {
  const db = getDB();
  if (!email || !password) {
    throw Object.assign(new Error("Email and password are required"), { statusCode: 400 });
  }
  const user = await db.collection("users").findOne({ email: String(email).trim().toLowerCase() });
  if (!user) throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
  if (!user.passwordHash) {
    throw Object.assign(new Error("This account uses Google Sign-In. Please continue with Google."), { statusCode: 401 });
  }

  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });

  if (user.isBanned) throw Object.assign(new Error("Account is banned"), { statusCode: 403 });

  const token = generateToken(user._id.toString(), user.role, user.tokenVersion || 0);
  return {
    user: {
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      sellerStatus: user.sellerStatus,
      name: user.name,
      profileImage: user.profileImage || null,
      storeId: user.storeId?.toString() || null,
    },
    token,
  };
};

export const requestPasswordReset = async (email) => {
  if (
    typeof email !== "string"
    || email.trim().length > 254
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    throw Object.assign(new Error("Enter a valid email address"), { statusCode: 400 });
  }

  const mailConfig = passwordResetMailConfig();
  const normalizedEmail = email.trim().toLowerCase();
  const emailHash = createHmac("sha256", JWT_SECRET).update(normalizedEmail).digest("hex");
  const db = getDB();
  const now = new Date();
  const user = await db.collection("users").findOne(
    { email: normalizedEmail },
    { projection: { _id: 1, passwordHash: 1 } }
  );
  const canResetPassword = Boolean(user?.passwordHash);
  const rawToken = canResetPassword ? randomBytes(32).toString("hex") : null;
  const tokenHash = rawToken ? createHash("sha256").update(rawToken).digest("hex") : null;
  const resetPageUrl = new URL(mailConfig.resetPageUrl);
  if (rawToken) resetPageUrl.searchParams.set("token", rawToken);

  try {
    const reservation = await db.collection(passwordResetCollection).updateOne(
      { emailHash, requestedAt: { $lte: new Date(now.getTime() - passwordResetCooldownMs) } },
      {
        $set: {
          emailHash,
          userId: canResetPassword ? user._id : null,
          tokenHash,
          requestedAt: now,
          expiresAt: new Date(now.getTime() + (canResetPassword ? passwordResetLifetimeMs : passwordResetCooldownMs)),
        },
      },
      { upsert: true }
    );
    if (reservation.matchedCount === 0 && reservation.upsertedCount === 0) return;
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.emailHash) return;
    throw error;
  }

  if (!canResetPassword) return;

  const transporter = nodemailer.createTransport({
    host: mailConfig.host,
    port: mailConfig.port,
    secure: mailConfig.secure,
    requireTLS: !mailConfig.secure,
    auth: mailConfig.auth,
  });
  const resetUrl = resetPageUrl.toString();
  try {
    await transporter.sendMail({
      from: mailConfig.from,
      to: normalizedEmail,
      subject: "Reset your GreenBasket password",
      text: `Use this link to choose a new password: ${resetUrl}\n\nThis link expires in 30 minutes and can only be used once. If you did not request a password reset, you can ignore this email.`,
      html: `<p>Use the link below to choose a new GreenBasket password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 30 minutes and can only be used once. If you did not request a password reset, you can ignore this email.</p>`,
    });
  } catch (error) {
    await db.collection(passwordResetCollection).deleteOne({ emailHash, tokenHash });
    console.error("Password reset email delivery failed:", error.message);
    throw Object.assign(new Error("Password reset email could not be sent. Try again later."), { statusCode: 503 });
  }
};

export const resetPassword = async (token, password) => {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
    throw Object.assign(new Error("This password reset link is invalid or expired"), { statusCode: 400 });
  }
  if (!validPassword(password)) {
    throw Object.assign(
      new Error("Password must be at least 6 characters and contain one uppercase and one lowercase letter"),
      { statusCode: 400 }
    );
  }

  const passwordHash = await bcrypt.hash(password, saltRounds);
  const db = getDB();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const resetRequest = await db.collection(passwordResetCollection).findOneAndDelete(
    { tokenHash, expiresAt: { $gt: new Date() }, userId: { $type: "objectId" } },
    { includeResultMetadata: false }
  );
  if (!resetRequest) {
    throw Object.assign(new Error("This password reset link is invalid or expired"), { statusCode: 400 });
  }

  const updated = await db.collection("users").updateOne(
    { _id: resetRequest.userId, passwordHash: { $type: "string" } },
    { $set: { passwordHash, updatedAt: new Date() }, $inc: { tokenVersion: 1 } }
  );
  if (updated.matchedCount !== 1) {
    throw Object.assign(new Error("This password reset link is invalid or expired"), { statusCode: 400 });
  }

  await db.collection(passwordResetCollection).deleteMany({ userId: resetRequest.userId });
};

export const googleLoginUser = async (idToken) => {
  if (!idToken || typeof idToken !== "string") {
    throw Object.assign(new Error("Google ID token is required"), { statusCode: 400 });
  }

  const expectedClientId = process.env.GOOGLE_CLIENT_ID;
  if (!expectedClientId) {
    throw Object.assign(new Error("Google Sign-In is not configured on the API"), { statusCode: 503 });
  }

  const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const res = await fetch(verifyUrl);
  if (!res.ok) {
    throw Object.assign(new Error("Invalid Google authentication token"), { statusCode: 401 });
  }
  const payload = await res.json();

  if (payload.aud !== expectedClientId) {
    throw Object.assign(new Error("Google token audience mismatch"), { statusCode: 401 });
  }

  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (!payload.email || !emailVerified) {
    throw Object.assign(new Error("Google email must be verified"), { statusCode: 401 });
  }

  const db = getDB();
  const normalizedEmail = String(payload.email).trim().toLowerCase();
  let user = await db.collection("users").findOne({ email: normalizedEmail });

  if (user) {
    if (user.isBanned) {
      throw Object.assign(new Error("Account is banned"), { statusCode: 403 });
    }
    const updateSet = { updatedAt: new Date() };
    if (!user.profileImage && payload.picture) updateSet.profileImage = payload.picture;
    if (!user.googleId && payload.sub) updateSet.googleId = payload.sub;
    if (Object.keys(updateSet).length > 1) {
      await db.collection("users").updateOne({ _id: user._id }, { $set: updateSet });
      user = await db.collection("users").findOne({ _id: user._id });
    }
  } else {
    const userDoc = {
      name: payload.name || normalizedEmail.split("@")[0],
      email: normalizedEmail,
      passwordHash: null,
      tokenVersion: 0,
      googleId: payload.sub || null,
      authProvider: "google",
      profileImage: payload.picture || null,
      phone: null,
      address: null,
      role: "user",
      sellerStatus: null,
      businessName: null,
      businessDescription: null,
      isBanned: false,
      wishlist: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await db.collection("users").insertOne(userDoc);
    user = { ...userDoc, _id: result.insertedId };
  }

  const token = generateToken(user._id.toString(), user.role, user.tokenVersion || 0);
  return {
    user: {
      _id: user._id,
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      sellerStatus: user.sellerStatus,
      name: user.name,
      profileImage: user.profileImage || null,
      storeId: user.storeId?.toString() || null,
    },
    token,
  };
};

export const getUserById = async (userId) => {
  const db = getDB();
  const user = await db.collection("users").findOne(
    { _id: new ObjectId(userId) },
    { projection: { passwordHash: 0, tokenVersion: 0 } }
  );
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
    db.collection("users").find(query, { projection: { passwordHash: 0, tokenVersion: 0 } }).skip(skip).limit(limit).toArray(),
    db.collection("users").countDocuments(query),
  ]);
  return { users, total, page, limit, totalPages: Math.ceil(total / limit) };
};
