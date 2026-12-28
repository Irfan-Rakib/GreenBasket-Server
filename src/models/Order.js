export const collectionName = "orders";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ buyerId: 1 });
  await db.collection(collectionName).createIndex({ sellerId: 1 });
  await db.collection(collectionName).createIndex({ storeId: 1 });
  await db.collection(collectionName).createIndex({ listingId: 1 });
  await db.collection(collectionName).createIndex({ status: 1 });
  await db.collection(collectionName).createIndex({ paymentStatus: 1 });
  await db.collection(collectionName).createIndex({ createdAt: -1 });
};

export default {
  collectionName,
  createIndexes,
};
