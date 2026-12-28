export const collectionName = "carts";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ userId: 1 }, { unique: true });
};

export default { collectionName, createIndexes };
