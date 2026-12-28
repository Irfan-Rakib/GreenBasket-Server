export const collectionName = "reviews";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ orderId: 1 }, { unique: true });
  await db.collection(collectionName).createIndex({ reviewerId: 1 });
  await db.collection(collectionName).createIndex({ sellerId: 1 });
  await db.collection(collectionName).createIndex({ listingId: 1 });
  await db.collection(collectionName).createIndex({ createdAt: -1 });
};

export default {
  collectionName,
  createIndexes,
};
