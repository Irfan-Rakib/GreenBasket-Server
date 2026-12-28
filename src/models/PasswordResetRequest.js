export const collectionName = "passwordResetRequests";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ emailHash: 1 }, { unique: true });
  await db.collection(collectionName).createIndex(
    { tokenHash: 1 },
    { unique: true, partialFilterExpression: { tokenHash: { $type: "string" } } }
  );
  await db.collection(collectionName).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
};

export default { collectionName, createIndexes };
