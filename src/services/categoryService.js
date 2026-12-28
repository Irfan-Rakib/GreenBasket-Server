import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const createCategory = async (data) => {
  const db = getDB();
  const { name, description, image, isActive } = data;
  const existing = await db.collection("categories").findOne({ name });
  if (existing) throw Object.assign(new Error("Category already exists"), { statusCode: 409 });

  const doc = {
    name,
    description: description || "",
    image: image || null,
    isActive: isActive !== false,
    createdAt: new Date(),
  };
  const result = await db.collection("categories").insertOne(doc);
  return { ...doc, _id: result.insertedId };
};

export const getCategories = async (onlyActive = false) => {
  const db = getDB();
  const query = onlyActive ? { isActive: true } : {};
  return db.collection("categories").find(query).sort({ name: 1 }).toArray();
};

export const getCategoryById = async (id) => {
  const db = getDB();
  const cat = await db.collection("categories").findOne({ _id: new ObjectId(id) });
  if (!cat) throw Object.assign(new Error("Category not found"), { statusCode: 404 });
  return cat;
};

export const updateCategory = async (id, updates) => {
  const db = getDB();
  const allowed = ["name", "description", "image", "isActive"];
  const set = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) set[key] = updates[key];
  }
  const result = await db.collection("categories").findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: set },
    { returnDocument: "after", includeResultMetadata: true }
  );
  if (!result.value) throw Object.assign(new Error("Category not found"), { statusCode: 404 });
  return result.value;
};

export const deleteCategory = async (id) => {
  const db = getDB();
  const listingCount = await db.collection("listings").countDocuments({ categoryId: id });
  if (listingCount > 0) {
    throw Object.assign(new Error("Cannot delete category with existing listings"), { statusCode: 400 });
  }
  const result = await db.collection("categories").deleteOne({ _id: new ObjectId(id) });
  if (result.deletedCount === 0) throw Object.assign(new Error("Category not found"), { statusCode: 404 });
  return { deleted: true };
};

export const seedDefaultCategories = async () => {
  const db = getDB();
  const defaults = [
    { name: "Electronics", description: "Phones, laptops, gadgets and accessories", isActive: true },
    { name: "Furniture", description: "Home and office furniture", isActive: true },
    { name: "Vehicles", description: "Cars, bikes and other vehicles", isActive: true },
    { name: "Books", description: "Books, novels and educational materials", isActive: true },
    { name: "Fashion", description: "Clothing, shoes and accessories", isActive: true },
    { name: "Home Appliances", description: "Kitchen and home appliances", isActive: true },
  ];
  for (const cat of defaults) {
    const exists = await db.collection("categories").findOne({ name: cat.name });
    if (!exists) await db.collection("categories").insertOne({ ...cat, createdAt: new Date() });
  }
};
