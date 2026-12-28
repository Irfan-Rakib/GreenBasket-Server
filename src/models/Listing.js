export const collectionName = "listings";

export const createIndexes = async (db) => {
  await db.collection(collectionName).createIndex({ sellerId: 1 });
  await db.collection(collectionName).createIndex({ storeId: 1 });
  await db.collection(collectionName).createIndex({ categoryId: 1 });
  await db.collection(collectionName).createIndex({ status: 1 });
  await db.collection(collectionName).createIndex({ stock: 1 });
  await db.collection(collectionName).createIndex({ isFeatured: 1 });
  await db.collection(collectionName).createIndex({ createdAt: -1 });
  await db.collection(collectionName).createIndex({
    title: "text",
    description: "text",
  });
};

export default {
  collectionName,
  createIndexes,
};
