export const collectionName = "categories";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ name: 1 }, { unique: true });
  await db.collection(collectionName).createIndex({ isActive: 1 });
};

export default {
  collectionName,
  createIndexes,
};
