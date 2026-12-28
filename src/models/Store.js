export const collectionName = "stores";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ managerId: 1 }, { unique: true });
  await db.collection(collectionName).createIndex({ isActive: 1, name: 1 });
};

export default { collectionName, createIndexes };
