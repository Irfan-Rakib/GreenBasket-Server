export const collectionName = "users";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ email: 1 }, { unique: true });
};

export default {
  collectionName,
  createIndexes,
};
