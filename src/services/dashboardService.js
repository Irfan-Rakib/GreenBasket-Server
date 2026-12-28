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
        { $project: { passwordHash: 0 } },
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
        { $project: { passwordHash: 0 } },
      ],
      as: "seller",
    },
  },
  { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
];

export const getAdminStats = async () => {
  const db = getDB();

  const [
    totalUsers,
    totalSellers,
    approvedSellers,
    pendingSellerAccounts,
    pendingApplications,
    totalListings,
    totalOrders,
    revenueRows,
    listingStatus,
    monthlyOrders,
    monthlyRevenue,
    popularCategories,
    sellerTrends,
  ] = await Promise.all([
    db.collection("users").countDocuments({}),
    db.collection("users").countDocuments({ role: "seller" }),
    db.collection("users").countDocuments({ role: "seller", sellerStatus: "approved" }),
    db.collection("users").countDocuments({ role: "seller", sellerStatus: "pending" }),
    db.collection("sellerApplications").countDocuments({ status: "pending" }),
    db.collection("listings").countDocuments({}),
    db.collection("orders").countDocuments({}),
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
    totalUsers,
    totalSellers,
    approvedSellers,
    pendingSellers: pendingSellerAccounts + pendingApplications,
    pendingSellerAccounts,
    pendingApplications,
    totalListings,
    totalOrders,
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

  const [
    listingStats,
    orderStats,
    revenueRows,
    pendingShipments,
    monthlySales,
  ] = await Promise.all([
    db.collection("listings").aggregate([
      { $match: { sellerId: sid } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
    db.collection("orders").aggregate([
      { $match: { sellerId: sid } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
    db.collection("orders")
      .aggregate([
        { $match: { sellerId: sid, paymentStatus: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
    db.collection("orders").countDocuments({ sellerId: sid, status: "shipped" }),
    db.collection("orders").aggregate([
      { $match: { sellerId: sid, paymentStatus: "paid" } },
      ...monthPipeline,
      { $group: { _id: "$month", total: { $sum: "$amount" } } },
      { $sort: { _id: 1 } },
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
    activeListings: byListingStatus.approved || 0,
    pendingListings: byListingStatus.pending || 0,
    soldListings: byListingStatus.sold || 0,
    rejectedListings: byListingStatus.rejected || 0,
    totalOrders: Object.values(byOrderStatus).reduce((a, b) => a + b, 0),
    totalSales: byOrderStatus.confirmed || 0,
    totalRevenue: revenueRows[0]?.total || 0,
    pendingShipments,
    monthlySales,
  };
};

export const getBuyerStats = async (buyerId) => {
  const db = getDB();
  const bid = toObjectId(buyerId, "buyerId");

  const [totalOrders, totalSpent, wishlistCount, recentOrders, recentReviews] = await Promise.all([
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
      { $match: { reviewerId: bid.toString() } },
      { $sort: { createdAt: -1 } },
      { $limit: 5 },
    ]).toArray(),
  ]);

  return {
    totalOrders,
    totalAmountSpent: totalSpent[0]?.total || 0,
    wishlistCount,
    recentOrders: recentOrders.map((order) => ({
      ...order,
      listing: order.listing || null,
      buyer: order.buyer || null,
      seller: order.seller || null,
    })),
    recentReviews,
  };
};