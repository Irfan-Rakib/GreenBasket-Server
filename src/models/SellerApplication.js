export const collectionName = "sellerApplications";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ userId: 1 }, { unique: true });
  await db.collection(collectionName).createIndex({ status: 1 });
  await db.collection(collectionName).createIndex({ createdAt: -1 });
};

export default {
  collectionName,
  createIndexes,
};
