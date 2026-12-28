import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const requiredText = (value, label, maxLength = 160) => {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) {
    throw Object.assign(new Error(`${label} is required and must be under ${maxLength} characters`), { statusCode: 400 });
  }
  return text;
};

export const getStores = async ({ includeInactive = false } = {}) => {
  const db = getDB();
  const query = includeInactive ? {} : { isActive: true };
  return db.collection("stores").find(query).sort({ name: 1 }).toArray();
};

export const getStoreById = async (id) => {
  const db = getDB();
  const store = await db.collection("stores").findOne({
    _id: toObjectId(id, "storeId"),
    isActive: true,
  });
  if (!store) throw Object.assign(new Error("Store not found"), { statusCode: 404 });
  return store;
};

export const getMyStore = async (managerId) => {
  const db = getDB();
  return db.collection("stores").findOne({ managerId: toObjectId(managerId, "managerId") });
};

export const createStore = async (data) => {
  const db = getDB();
  const managerId = toObjectId(data.managerId, "managerId");
  const manager = await db.collection("users").findOne({ _id: managerId });
  if (!manager || manager.role !== "seller" || manager.sellerStatus !== "approved" || manager.isBanned) {
    throw Object.assign(new Error("Choose an approved, active store manager"), { statusCode: 400 });
  }
  if (manager.storeId || await db.collection("stores").findOne({ managerId })) {
    throw Object.assign(new Error("This manager already has an assigned store"), { statusCode: 409 });
  }

  const now = new Date();
  const store = {
    name: requiredText(data.name, "Store name"),
    description: String(data.description || "").trim(),
    phone: requiredText(data.phone, "Store phone", 40),
    address: requiredText(data.address, "Store address", 300),
    city: requiredText(data.city, "Store city", 100),
    image: data.image ? String(data.image).trim() : null,
    managerId,
    isActive: data.isActive !== false,
    createdAt: now,
    updatedAt: now,
  };

  let result;
  try {
    result = await db.collection("stores").insertOne(store);
  } catch (err) {
    if (err.code === 11000) {
      throw Object.assign(new Error("This manager already has an assigned store"), { statusCode: 409 });
    }
    throw err;
  }
  const assignment = await db.collection("users").updateOne(
    { _id: managerId, role: "seller", sellerStatus: "approved", storeId: { $exists: false } },
    {
      $set: {
        storeId: result.insertedId,
        businessName: store.name,
        businessDescription: store.description,
        updatedAt: now,
      },
    }
  );
  if (assignment.matchedCount !== 1) {
    await db.collection("stores").deleteOne({ _id: result.insertedId });
    throw Object.assign(new Error("This manager already has an assigned store"), { statusCode: 409 });
  }
  return { ...store, _id: result.insertedId };
};

export const updateStore = async (id, managerId, updates, isAdmin = false) => {
  const db = getDB();
  const storeId = toObjectId(id, "storeId");
  const store = await db.collection("stores").findOne({ _id: storeId });
  if (!store) throw Object.assign(new Error("Store not found"), { statusCode: 404 });
  if (!isAdmin && store.managerId.toString() !== String(managerId)) {
    throw Object.assign(new Error("Not authorized to update this store"), { statusCode: 403 });
  }

  const set = {};
  for (const key of ["name", "description", "phone", "address", "city", "image"]) {
    if (updates[key] !== undefined) {
      set[key] = key === "name" || key === "phone" || key === "address" || key === "city"
        ? requiredText(updates[key], `Store ${key}`)
        : key === "image" && updates[key] === ""
          ? null
          : String(updates[key]).trim();
    }
  }
  if (isAdmin && updates.isActive !== undefined) set.isActive = Boolean(updates.isActive);
  if (Object.keys(set).length === 0) {
    throw Object.assign(new Error("No valid store fields provided"), { statusCode: 400 });
  }
  set.updatedAt = new Date();

  const result = await db.collection("stores").findOneAndUpdate(
    { _id: storeId },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  if (set.name !== undefined || set.description !== undefined) {
    const userSet = { updatedAt: new Date() };
    if (set.name !== undefined) userSet.businessName = set.name;
    if (set.description !== undefined) userSet.businessDescription = set.description;
    await db.collection("users").updateOne({ _id: store.managerId }, { $set: userSet });
  }
  return result.value;
};

export const getAvailableManagers = async () => {
  const db = getDB();
  return db.collection("users").find(
    { role: "seller", sellerStatus: "approved", isBanned: { $ne: true }, storeId: { $exists: false } },
    { projection: { passwordHash: 0, tokenVersion: 0, wishlist: 0 } }
  ).sort({ name: 1 }).toArray();
};
