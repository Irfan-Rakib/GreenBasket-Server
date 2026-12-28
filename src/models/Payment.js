export const collectionName = "payments";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ orderId: 1 }, { unique: true });
  await db.collection(collectionName).createIndex({ transactionId: 1 }, { unique: true, sparse: true });
  await db.collection(collectionName).createIndex({ status: 1 });
  await db.collection(collectionName).createIndex({ createdAt: -1 });
};

export default {
  collectionName,
  createIndexes,
};
