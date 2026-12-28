import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

export const getAdminStats = async () => {
  const db = getDB();
  const [
    totalUsers,
    totalSellers,
    pendingSellers,
    totalListings,
    totalOrders,
    totalRevenue,
  ] = await Promise.all([
    db.collection("users").countDocuments({}),
    db.collection("users").countDocuments({ role: "seller" }),
    db.collection("sellerApplications").countDocuments({ status: "pending" }),
    db.collection("listings").countDocuments({}),
    db.collection("orders").countDocuments({}),
    db.collection("orders").aggregate([
      { $match: { paymentStatus: "paid" } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]).toArray(),
  ]);

  const listingStatus = await db.collection("listings").aggregate([
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]).toArray();

  const monthlyOrders = await db.collection("orders").aggregate([
    { $group: { _id: { $month: "$createdAt" }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).toArray();

  const monthlyRevenue = await db.collection("orders").aggregate([
    { $match: { paymentStatus: "paid" } },
    { $group: { _id: { $month: "$createdAt" }, total: { $sum: "$amount" } } },
    { $sort: { _id: 1 } },
  ]).toArray();

  const popularCategories = await db.collection("listings").aggregate([
    { $group: { _id: "$categoryId", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 5 },
  ]).toArray();

  return {
    totalUsers,
    totalSellers,
    pendingSellers,
    approvedSellers: totalSellers - pendingSellers,
    totalListings,
    listingStatusDistribution: listingStatus,
    totalOrders,
    totalRevenue: totalRevenue[0]?.total || 0,
    monthlyOrders,
    monthlyRevenue,
    popularCategories,
  };
};

export const getSellerStats = async (sellerId) => {
  const db = getDB();
  const [
    totalListings,
    activeListings,
    pendingListings,
    soldListings,
    totalOrders,
    totalRevenue,
    pendingShipments,
  ] = await Promise.all([
    db.collection("listings").countDocuments({ sellerId }),
    db.collection("listings").countDocuments({ sellerId, status: "active" }),
    db.collection("listings").countDocuments({ sellerId, status: "pending" }),
    db.collection("listings").countDocuments({ sellerId, status: "sold" }),
    db.collection("orders").countDocuments({ sellerId }),
    db.collection("orders").aggregate([
      { $match: { sellerId, paymentStatus: "paid" } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]).toArray(),
    db.collection("orders").countDocuments({ sellerId, status: "shipped" }),
  ]);

  const monthlySales = await db.collection("orders").aggregate([
    { $match: { sellerId, paymentStatus: "paid" } },
    { $group: { _id: { $month: "$createdAt" }, total: { $sum: "$amount" } } },
    { $sort: { _id: 1 } },
  ]).toArray();

  return {
    totalListings,
    activeListings,
    pendingListings,
    soldListings,
    totalOrders,
    totalRevenue: totalRevenue[0]?.total || 0,
    pendingShipments,
    monthlySales,
  };
};

export const getBuyerStats = async (buyerId) => {
  const db = getDB();
  const [
    totalOrders,
    totalSpent,
    wishlistCount,
  ] = await Promise.all([
    db.collection("orders").countDocuments({ buyerId }),
    db.collection("orders").aggregate([
      { $match: { buyerId, paymentStatus: "paid" } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]).toArray(),
    db.collection("wishlist").countDocuments({ userId: buyerId }),
  ]);

  const recentOrders = await db.collection("orders")
    .find({ buyerId })
    .sort({ createdAt: -1 })
    .limit(5)
    .toArray();

  return {
    totalOrders,
    totalAmountSpent: totalSpent[0]?.total || 0,
    wishlistCount,
    recentOrders,
  };
};
