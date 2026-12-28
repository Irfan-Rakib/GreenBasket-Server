export const collectionName = "wishlist";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ userId: 1, listingId: 1 }, { unique: true });
  await db.collection(collectionName).createIndex({ userId: 1 });
};

export default {
  collectionName,
  createIndexes,
};
