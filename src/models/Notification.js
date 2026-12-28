export const collectionName = "notifications";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ userId: 1, createdAt: -1 });
  await db.collection(collectionName).createIndex({ read: 1 });
};

export default {
  collectionName,
  createIndexes,
};
