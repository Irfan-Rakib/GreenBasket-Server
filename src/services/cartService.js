import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const parseQuantity = (value) => {
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw Object.assign(new Error("Quantity must be a whole number between 1 and 99"), { statusCode: 400 });
  }
  return quantity;
};

const toCents = (value) => Math.round(Number(value || 0) * 100);
const fromCents = (value) => value / 100;

const getAvailableProduct = async (db, productId) => {
  const product = await db.collection("listings").findOne({
    _id: toObjectId(productId, "productId"),
    status: "approved",
    deletedAt: null,
  });
  if (!product || !product.storeId) {
    throw Object.assign(new Error("Product is no longer available"), { statusCode: 404 });
  }
  const store = await db.collection("stores").findOne({ _id: product.storeId, isActive: true });
  if (!store) throw Object.assign(new Error("This store is not currently accepting orders"), { statusCode: 400 });
  return { ...product, store };
};

export const getCart = async (userId) => {
  const db = getDB();
  const cart = await db.collection("carts").findOne({ userId: toObjectId(userId, "userId") });
  if (!cart || cart.items.length === 0) {
    return { items: [], itemCount: 0, subtotal: 0, savings: 0, deliveryFee: 0, total: 0, store: null };
  }

  const productIds = cart.items.map((item) => item.productId);
  const products = await db.collection("listings").find({ _id: { $in: productIds } }).toArray();
  const productById = new Map(products.map((product) => [product._id.toString(), product]));
  const storeId = cart.storeId?.toString();
  const store = storeId
    ? await db.collection("stores").findOne({ _id: new ObjectId(storeId) })
    : null;

  let subtotalCents = 0;
  let savingsCents = 0;
  let itemCount = 0;
  const items = cart.items.map((cartItem) => {
    const product = productById.get(cartItem.productId.toString());
    const unavailable = !product || product.status !== "approved" || product.deletedAt || product.stock < cartItem.quantity || !store?.isActive;
    const unitPriceCents = toCents(product?.discountPrice || product?.price);
    const originalPriceCents = toCents(product?.price);
    const lineTotalCents = unitPriceCents * cartItem.quantity;
    subtotalCents += unavailable ? 0 : lineTotalCents;
    savingsCents += unavailable ? 0 : Math.max(0, originalPriceCents - unitPriceCents) * cartItem.quantity;
    itemCount += cartItem.quantity;
    return {
      productId: cartItem.productId,
      product: product || null,
      quantity: cartItem.quantity,
      unitPrice: fromCents(unitPriceCents),
      lineTotal: fromCents(lineTotalCents),
      unavailable,
    };
  });

  const deliveryFeeCents = subtotalCents === 0 || subtotalCents >= 5000 ? 0 : 499;
  const totalCents = subtotalCents + deliveryFeeCents;
  return {
    items,
    itemCount,
    subtotal: fromCents(subtotalCents),
    savings: fromCents(savingsCents),
    deliveryFee: fromCents(deliveryFeeCents),
    total: fromCents(totalCents),
    store,
  };
};

export const addCartItem = async (userId, productId, value) => {
  const db = getDB();
  const uid = toObjectId(userId, "userId");
  const product = await getAvailableProduct(db, productId);
  const quantity = parseQuantity(value);
  if (product.stock < quantity) {
    throw Object.assign(new Error("There is not enough stock for that quantity"), { statusCode: 409 });
  }
  if (product.sellerId?.toString() === uid.toString()) {
    throw Object.assign(new Error("You cannot add your own store products to your cart"), { statusCode: 400 });
  }

  const cart = await db.collection("carts").findOne({ userId: uid });
  if (cart?.storeId && cart.storeId.toString() !== product.storeId.toString()) {
    throw Object.assign(new Error("A cart can contain products from one store at a time"), { statusCode: 409 });
  }
  const items = cart?.items || [];
  const existing = items.find((item) => item.productId.toString() === product._id.toString());
  if (existing) {
    const nextQuantity = existing.quantity + quantity;
    if (nextQuantity > product.stock) {
      throw Object.assign(new Error("There is not enough stock for that quantity"), { statusCode: 409 });
    }
    existing.quantity = nextQuantity;
  } else {
    items.push({ productId: product._id, quantity });
  }

  await db.collection("carts").updateOne(
    { userId: uid },
    {
      $set: { storeId: product.storeId, items, updatedAt: new Date() },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  );
  return getCart(userId);
};

export const updateCartItem = async (userId, productId, value) => {
  const db = getDB();
  const uid = toObjectId(userId, "userId");
  const pid = toObjectId(productId, "productId");
  const quantity = parseQuantity(value);
  const product = await getAvailableProduct(db, pid);
  if (product.stock < quantity) {
    throw Object.assign(new Error("There is not enough stock for that quantity"), { statusCode: 409 });
  }
  const cart = await db.collection("carts").findOne({ userId: uid });
  if (!cart || !cart.items.some((item) => item.productId.toString() === pid.toString())) {
    throw Object.assign(new Error("Product is not in your cart"), { statusCode: 404 });
  }
  const items = cart.items.map((item) => (
    item.productId.toString() === pid.toString() ? { ...item, quantity } : item
  ));
  await db.collection("carts").updateOne({ userId: uid }, { $set: { items, updatedAt: new Date() } });
  return getCart(userId);
};

export const removeCartItem = async (userId, productId) => {
  const db = getDB();
  const uid = toObjectId(userId, "userId");
  const pid = toObjectId(productId, "productId");
  const cart = await db.collection("carts").findOne({ userId: uid });
  if (!cart) return getCart(userId);
  const items = cart.items.filter((item) => item.productId.toString() !== pid.toString());
  await db.collection("carts").updateOne(
    { userId: uid },
    {
      $set: {
        items,
        storeId: items.length ? cart.storeId : null,
        updatedAt: new Date(),
      },
    }
  );
  return getCart(userId);
};

export const clearCart = async (userId) => {
  const db = getDB();
  await db.collection("carts").deleteOne({ userId: toObjectId(userId, "userId") });
};
