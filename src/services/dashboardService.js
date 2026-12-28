import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";

const toObjectId = (id, label = "id") => {
  if (!id || !/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw Object.assign(new Error(`Invalid ${label}`), { statusCode: 400 });
  }
  return new ObjectId(id);
};

const monthPipeline = [
  { $set: { month: { $dateTrunc: { date: "$createdAt", unit: "month" } } } },
];

const orderLookupPipeline = [
  {
    $lookup: {
      from: "listings",
      localField: "listingId",
      foreignField: "_id",
      as: "listing",
    },
  },
  { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "users",
      let: { buyerId: "$buyerId" },
      pipeline: [
        { $match: { $expr: { $eq: ["$_id", "$$buyerId"] } } },
        { $project: { passwordHash: 0, tokenVersion: 0 } },
      ],
      as: "buyer",
    },
  },
  { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "users",
      let: { sellerId: "$sellerId" },
      pipeline: [
        { $match: { $expr: { $eq: ["$_id", "$$sellerId"] } } },
        { $project: { passwordHash: 0, tokenVersion: 0 } },
      ],
      as: "seller",
    },
  },
  { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: "stores",
      localField: "storeId",
      foreignField: "_id",
      as: "store",
    },
  },
  { $unwind: { path: "$store", preserveNullAndEmptyArrays: true } },
];

export const getAdminStats = async () => {
  const db = getDB();

  const [
    totalCustomers,
    totalUsers,
    totalSellers,
    approvedSellers,
    pendingSellerAccounts,
    pendingApplications,
    totalListings,
    totalStores,
    totalOrders,
    pendingOrders,
    deliveredOrders,
    revenueRows,
    listingStatus,
    monthlyOrders,
    monthlyRevenue,
    popularCategories,
    sellerTrends,
  ] = await Promise.all([
    db.collection("users").countDocuments({ role: "user" }),
    db.collection("users").countDocuments({}),
    db.collection("users").countDocuments({ role: "seller" }),
    db.collection("users").countDocuments({ role: "seller", sellerStatus: "approved" }),
    db.collection("users").countDocuments({ role: "seller", sellerStatus: "pending" }),
    db.collection("sellerApplications").countDocuments({ status: "pending" }),
    db.collection("listings").countDocuments({ deletedAt: null }),
    db.collection("stores").countDocuments({}),
    db.collection("orders").countDocuments({}),
    db.collection("orders").countDocuments({ status: "pending" }),
    db.collection("orders").countDocuments({ status: "delivered" }),
    db.collection("orders")
      .aggregate([{ $match: { paymentStatus: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" } } }])
      .toArray(),
    db.collection("listings").aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    db.collection("orders").aggregate([
      { $match: { paymentStatus: "paid" } },
      ...monthPipeline,
      { $group: { _id: "$month", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { paymentStatus: "paid" } },
      ...monthPipeline,
      { $group: { _id: "$month", total: { $sum: "$amount" } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
    db.collection("listings").aggregate([
      { $match: { status: "approved" } },
      {
        $lookup: {
          from: "categories",
          localField: "categoryId",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      { $group: { _id: "$category.name", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]).toArray(),
    db.collection("sellerApplications").aggregate([
      ...monthPipeline,
      {
        $group: {
          _id: { month: "$month", status: "$status" },
          count: { $sum: 1 },
        },
      },
      { $sort: { "_id.month": 1 } },
    ]).toArray(),
  ]);

  return {
    totalCustomers,
    totalUsers,
    totalSellers,
    totalStoreManagers: totalSellers,
    approvedSellers,
    pendingSellers: pendingApplications,
    pendingSellerAccounts,
    pendingApplications,
    totalListings,
    totalProducts: totalListings,
    totalStores,
    totalOrders,
    pendingOrders,
    deliveredOrders,
    totalRevenue: revenueRows[0]?.total || 0,
    listingStatusDistribution: listingStatus,
    monthlyOrders,
    monthlyRevenue,
    popularCategories,
    sellerApprovalTrends: sellerTrends,
  };
};

export const getSellerStats = async (sellerId) => {
  const db = getDB();
  const sid = toObjectId(sellerId, "sellerId");
  const manager = await db.collection("users").findOne(
    { _id: sid },
    { projection: { storeId: 1 } }
  );
  if (!manager?.storeId) {
    return {
      totalListings: 0,
      activeListings: 0,
      availableProducts: 0,
      pendingListings: 0,
      soldListings: 0,
      rejectedListings: 0,
      totalOrders: 0,
      totalSales: 0,
      totalRevenue: 0,
      pendingShipments: 0,
      pendingOrders: 0,
      completedOrders: 0,
      lowStockProducts: 0,
      outOfStockProducts: 0,
      recentOrders: [],
      monthlySales: [],
    };
  }
  const storeScope = { sellerId: sid, storeId: manager.storeId };

  const [
    listingStats,
    orderStats,
    revenueRows,
    pendingShipments,
    pendingOrders,
    completedOrders,
    availableProducts,
    monthlySales,
    lowStockProducts,
    outOfStockProducts,
    recentOrders,
  ] = await Promise.all([
    db.collection("listings").aggregate([
      { $match: { ...storeScope, deletedAt: null } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: storeScope },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
    db.collection("orders")
      .aggregate([
        { $match: { ...storeScope, paymentStatus: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
    db.collection("orders").countDocuments({ ...storeScope, status: { $in: ["confirmed", "preparing", "out_for_delivery"] } }),
    db.collection("orders").countDocuments({ ...storeScope, status: "pending" }),
    db.collection("orders").countDocuments({ ...storeScope, status: "delivered" }),
    db.collection("listings").countDocuments({ ...storeScope, status: "approved", stock: { $gt: 0 }, deletedAt: null }),
    db.collection("orders").aggregate([
      { $match: { ...storeScope, paymentStatus: "paid" } },
      ...monthPipeline,
      { $group: { _id: "$month", total: { $sum: "$amount" } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
    db.collection("listings").countDocuments({ ...storeScope, status: "approved", stock: { $gt: 0, $lte: 5 }, deletedAt: null }),
    db.collection("listings").countDocuments({ ...storeScope, status: "approved", stock: 0, deletedAt: null }),
    db.collection("orders").aggregate([
      { $match: storeScope },
      ...orderLookupPipeline,
      { $sort: { createdAt: -1 } },
      { $limit: 5 },
    ]).toArray(),
  ]);

  const byListingStatus = listingStats.reduce((acc, row) => {
    acc[row._id] = row.count;
    return acc;
  }, {});
  const byOrderStatus = orderStats.reduce((acc, row) => {
    acc[row._id] = row.count;
    return acc;
  }, {});

  return {
    totalListings: Object.values(byListingStatus).reduce((a, b) => a + b, 0),
    activeListings: availableProducts,
    availableProducts,
    pendingListings: byListingStatus.pending || 0,
    soldListings: byListingStatus.sold || 0,
    rejectedListings: byListingStatus.rejected || 0,
    totalOrders: Object.values(byOrderStatus).reduce((a, b) => a + b, 0),
    totalSales: revenueRows[0]?.total || 0,
    totalRevenue: revenueRows[0]?.total || 0,
    pendingShipments,
    pendingOrders,
    completedOrders,
    lowStockProducts,
    outOfStockProducts,
    recentOrders: recentOrders.map((order) => ({
      ...order,
      listing: order.listing || null,
      buyer: order.buyer || null,
      seller: order.seller || null,
      store: order.store || null,
    })),
    monthlySales,
  };
};

export const getBuyerStats = async (buyerId) => {
  const db = getDB();
  const bid = toObjectId(buyerId, "buyerId");

  const [
    totalOrders,
    totalSpent,
    wishlistCount,
    recentOrders,
    recentReviews,
    pendingOrders,
    completedOrders,
    cancelledOrders,
  ] = await Promise.all([
    db.collection("orders").countDocuments({ buyerId: bid }),
    db.collection("orders")
      .aggregate([
        { $match: { buyerId: bid, paymentStatus: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
    db.collection("wishlist").countDocuments({ userId: bid }),
    db.collection("orders").aggregate([
      { $match: { buyerId: bid } },
      ...orderLookupPipeline,
      { $sort: { createdAt: -1 } },
      { $limit: 5 },
    ]).toArray(),
    db.collection("reviews").aggregate([
      { $match: { reviewerId: bid } },
      { $sort: { createdAt: -1 } },
      { $limit: 5 },
    ]).toArray(),
    db.collection("orders").countDocuments({
      buyerId: bid,
      status: { $in: ["pending", "confirmed", "preparing", "out_for_delivery", "shipped"] },
    }),
    db.collection("orders").countDocuments({ buyerId: bid, status: "delivered" }),
    db.collection("orders").countDocuments({ buyerId: bid, status: "cancelled" }),
  ]);

  return {
    totalOrders,
    totalAmountSpent: totalSpent[0]?.total || 0,
    pendingOrders,
    completedOrders,
    cancelledOrders,
    wishlistCount,
    recentOrders: recentOrders.map((order) => ({
      ...order,
      listing: order.listing || null,
      buyer: order.buyer || null,
      seller: order.seller || null,
      store: order.store || null,
    })),
    recentReviews,
  };
};