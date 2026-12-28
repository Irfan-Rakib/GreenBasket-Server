import { MongoMemoryServer } from "mongodb-memory-server";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";

const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri();
process.env.MONGODB_DB_NAME = "greenbasket_test";
process.env.JWT_SECRET = "smoke-test-secret";
process.env.JWT_EXPIRES_IN = "1h";
process.env.FRONTEND_URL = "http://localhost:3000";
process.env.NODE_ENV = "test";

const { connectDB, getDB } = await import("./src/config/db.js");
const { default: app } = await import("./src/app.js");
const categoryService = await import("./src/services/categoryService.js");

await connectDB();
await categoryService.seedDefaultCategories();
const db = getDB();

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
const check = (name, condition, extra = "") => {
  if (condition) console.log(`PASS ${name}`);
  else {
    failures++;
    console.log(`FAIL ${name}`, extra);
  }
};

const api = async (path, { method = "GET", body, token } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, body: data?.data, raw: data };
};

const register = async (name, email, password, role) => {
  const result = await api("/api/auth/register", {
    method: "POST",
    body: { name, email, password, role, profileImage: null },
  });
  return result;
};

const login = async (email, password) => {
  const result = await api("/api/auth/login", { method: "POST", body: { email, password } });
  return result.body?.user?.userId ? result.body : null;
};

const hash = await bcrypt.hash("Admin@123", 10);
await db.collection("users").insertOne({
  name: "Admin",
  email: "admin@greenbasket.test",
  passwordHash: hash,
  role: "admin",
  sellerStatus: null,
  isBanned: false,
  wishlist: [],
  createdAt: new Date(),
  updatedAt: new Date(),
});

const adminLogin = await login("admin@greenbasket.test", "Admin@123");
check("admin login", !!adminLogin, JSON.stringify(adminLogin));
const adminToken = adminLogin?.token;
const adminMe = await api("/api/auth/me", { token: adminToken });
check("auth current user", adminMe.status === 200 && adminMe.body?.role === "admin", JSON.stringify(adminMe.raw));

const buyerReg = await register("Buyer Test", "buyer@test.test", "Buyer@123", "user");
check("buyer registration", buyerReg.status === 201, JSON.stringify(buyerReg.raw));
const buyerLogin = await login("buyer@test.test", "Buyer@123");
check("buyer login", !!buyerLogin, JSON.stringify(buyerLogin));
const buyerToken = buyerLogin?.token;

const sellerReg = await register("Seller Test", "seller@test.test", "Seller@123", "seller");
check("seller registration pending", sellerReg.status === 201 && sellerReg.body?.user?.sellerStatus === "pending", JSON.stringify(sellerReg.body?.user));
const sellerLogin = await login("seller@test.test", "Seller@123");
check("seller login while pending", !!sellerLogin, JSON.stringify(sellerLogin));
const sellerToken = sellerLogin?.token;

const rejectedListing = await api("/api/listings", {
  method: "POST",
  token: sellerToken,
  body: {
    title: "Pending test",
    description: "Should be blocked",
    categoryId: "000000000000000000000000",
    condition: "new",
    price: 10,
    location: "Dhaka",
  },
});
check("pending seller cannot create listing", rejectedListing.status === 403, JSON.stringify(rejectedListing));

const appResult = await api("/api/seller-applications/apply", {
  method: "POST",
  token: buyerToken,
  body: {
    businessName: "Test Store",
    businessDescription: "Test business description",
    nidOrDocument: "nid-test",
  },
});
check("seller application submitted", appResult.status === 201, JSON.stringify(appResult.raw));
const appId = appResult.body?._id;

const apps = await api("/api/seller-applications", { token: adminToken });
check("admin lists applications", apps.status === 200 && apps.body?.applications?.length === 1, JSON.stringify(apps.body?.applications?.length));
const reviewApp = await api(`/api/seller-applications/${appId}/review`, {
  method: "PATCH",
  token: adminToken,
  body: { status: "approved" },
});
check("admin approves seller", reviewApp.status === 200, JSON.stringify(reviewApp.raw));
const approvedSeller = await login("buyer@test.test", "Buyer@123");
check("approved user became seller", approvedSeller?.user?.role === "seller" && approvedSeller?.user?.sellerStatus === "approved", JSON.stringify(approvedSeller?.user));

const categories = await api("/api/categories");
check("categories seeded", categories.status === 200 && categories.body?.length >= 6, JSON.stringify(categories.body?.length));
const categoryId = categories.body?.[0]?._id;

const approvedSellerToken = buyerToken;

const buyer2Reg = await register("Buyer Two", "buyer2@test.test", "Buyer2@123", "user");
check("second buyer registration", buyer2Reg.status === 201, JSON.stringify(buyer2Reg.raw));
const buyer2Login = await login("buyer2@test.test", "Buyer2@123");
check("second buyer login", !!buyer2Login, JSON.stringify(buyer2Login));
const buyer2Token = buyer2Login?.token;
const buyer2Id = buyer2Reg?.body?.user?._id || buyer2Reg?.body?.user?.id;

const created = await api("/api/listings", {
  method: "POST",
  token: approvedSellerToken,
  body: {
    title: "Used iPhone 13",
    description: "Excellent condition phone",
    categoryId,
    condition: "like-new",
    price: 25000,
    location: "Dhaka",
    images: ["https://example.com/iphone.jpg"],
  },
});
check("approved seller creates pending listing", created.status === 201 && created.body?.status === "pending", JSON.stringify(created.raw));
const listingId = created.body?._id;

const publicBefore = await api("/api/listings");
check("pending listing is not public", !publicBefore.body?.listings?.some((l) => l._id === listingId), JSON.stringify(publicBefore.body?.listings?.length));

const approveListing = await api(`/api/admin/listings/${listingId}`, {
  method: "PATCH",
  token: adminToken,
  body: { status: "approved", isFeatured: true },
});
check("admin approves listing", approveListing.status === 200, JSON.stringify(approveListing.raw));

const publicAfter = await api("/api/listings?search=iphone");
check("approved listing is public", publicAfter.status === 200 && publicAfter.body?.listings?.some((l) => l._id === listingId), JSON.stringify(publicAfter.body?.listings?.length));
check("listing populated category", !!publicAfter.body?.listings?.[0]?.category?._id, JSON.stringify(publicAfter.body?.listings?.[0]?.category));
check("listing populated seller", !!publicAfter.body?.listings?.[0]?.seller?.name, JSON.stringify(publicAfter.body?.listings?.[0]?.seller));

const filtered = await api("/api/listings?minPrice=20000&maxPrice=30000&condition=like-new&sort=price-asc&page=1&limit=5");
check(
  "server-side filters/sort/pagination",
  filtered.status === 200
    && filtered.body?.listings?.length > 0
    && filtered.body?.listings?.every((l) => l.price >= 20000 && l.price <= 30000)
    && filtered.body?.listings?.[0]?.price === 25000
    && typeof filtered.body?.total === "number"
    && typeof filtered.body?.totalPages === "number",
  JSON.stringify(filtered.body)
);

await db.collection("listings").updateOne(
  { _id: new ObjectId(listingId) },
  { $set: { isFeatured: true, updatedAt: new Date() } }
);
const featured = await api("/api/listings?isFeatured=true&limit=100");
check(
  "featured listing filter",
  featured.status === 200 && featured.body?.listings?.some((l) => l._id === listingId),
  JSON.stringify(featured.body)
);

const wishlist = await api("/api/wishlist", { token: buyer2Token });
check("wishlist starts empty", wishlist.status === 200 && wishlist.body?.length === 0, JSON.stringify(wishlist.body));
const addWishlist = await api("/api/wishlist/" + listingId, { method: "POST", token: buyer2Token });
check("add to wishlist", addWishlist.status === 201, JSON.stringify(addWishlist.raw));
const wishlistAfter = await api("/api/wishlist", { token: buyer2Token });
check("wishlist returns public listing with relations", wishlistAfter.status === 200 && wishlistAfter.body?.[0]?.category?.name !== undefined, JSON.stringify(wishlistAfter.body?.[0]?.category));
const duplicateWishlist = await api("/api/wishlist/" + listingId, { method: "POST", token: buyer2Token });
check("duplicate wishlist blocked", duplicateWishlist.status === 409, JSON.stringify(duplicateWishlist.raw));

const order = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    listingId,
    shippingAddress: { name: "Buyer Two", phone: "1234", address: "Dhaka", city: "Dhaka" },
  },
});
check("order created with database price", order.status === 201 && order.body?.amount === 25000, JSON.stringify(order.raw));
const orderId = order.body?._id;

const checkout = await api("/api/payments/checkout", { method: "POST", token: buyer2Token, body: { orderId } });
check("checkout fails clearly without Stripe key", checkout.status === 500, JSON.stringify(checkout.raw));
const orderAfterFailedCheckout = await api(`/api/orders/${orderId}`, { token: buyer2Token });
check("failed checkout leaves order pending/unpaid", orderAfterFailedCheckout.body?.status === "pending" && orderAfterFailedCheckout.body?.paymentStatus === "unpaid", JSON.stringify(orderAfterFailedCheckout.body));

await db.collection("orders").updateOne(
  { _id: new ObjectId(orderId) },
  { $set: { status: "confirmed", paymentStatus: "paid", updatedAt: new Date() } }
);
await db.collection("listings").updateOne(
  { _id: new ObjectId(listingId) },
  { $set: { status: "sold", updatedAt: new Date() } }
);

const forbiddenOrder = await api(`/api/orders/${orderId}`, { token: sellerToken });
check("pending seller cannot view order", forbiddenOrder.status === 403, JSON.stringify(forbiddenOrder.raw));

const sellerOrders = await api("/api/orders/seller", { token: approvedSellerToken });
check("seller sees own sales", sellerOrders.status === 200 && sellerOrders.body?.orders?.some((o) => o._id === orderId), JSON.stringify(sellerOrders.body?.orders?.length));

const ship = await api(`/api/orders/${orderId}/ship`, { method: "PATCH", token: approvedSellerToken, body: { status: "shipped" } });
check("seller marks shipped", ship.status === 200 && ship.body?.status === "shipped", JSON.stringify(ship.raw));

const earlyReview = await api(`/api/reviews/orders/${orderId}`, {
  method: "POST",
  token: buyer2Token,
  body: { rating: 5, comment: "Too early" },
});
check("cannot review before delivery", earlyReview.status === 400, JSON.stringify(earlyReview.raw));

const deliver = await api(`/api/orders/${orderId}/deliver`, { method: "PATCH", token: buyer2Token, body: { status: "delivered" } });
check("buyer marks delivered", deliver.status === 200 && deliver.body?.status === "delivered", JSON.stringify(deliver.raw));

const review = await api(`/api/reviews/orders/${orderId}`, {
  method: "POST",
  token: buyer2Token,
  body: { rating: 5, comment: "Great product" },
});
check("buyer reviews delivered order", review.status === 201 && review.body?.sellerId === order.body?.sellerId?.toString(), JSON.stringify(review.raw));

const duplicateReview = await api(`/api/reviews/orders/${orderId}`, {
  method: "POST",
  token: buyer2Token,
  body: { rating: 4, comment: "Duplicate" },
});
check("one review per order", duplicateReview.status === 409, JSON.stringify(duplicateReview.raw));

const listingReviews = await api(`/api/reviews/listing/${listingId}`);
check("listing reviews populated", listingReviews.status === 200 && listingReviews.body?.some((r) => r.reviewer?.name === "Buyer Two"), JSON.stringify(listingReviews.raw));

const buyerStats = await api("/api/dashboard/buyer/stats", { token: buyer2Token });
check("buyer aggregation stats", buyerStats.status === 200 && buyerStats.body?.totalOrders === 1 && buyerStats.body?.totalAmountSpent === 25000, JSON.stringify(buyerStats.body));

const sellerStats = await api("/api/dashboard/seller/stats", { token: approvedSellerToken });
check("seller aggregation stats", sellerStats.status === 200 && sellerStats.body?.totalListings === 1 && sellerStats.body?.totalOrders === 1, JSON.stringify(sellerStats.body));

const adminStats = await api("/api/dashboard/admin/stats", { token: adminToken });
check("admin aggregation stats", adminStats.status === 200 && adminStats.body?.totalUsers >= 3 && adminStats.body?.totalListings === 1, JSON.stringify(adminStats.body));

const duplicateOrder = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    listingId,
    shippingAddress: { name: "Buyer Two", phone: "1234", address: "Dhaka", city: "Dhaka" },
  },
});
check("duplicate active order blocked", [400, 409].includes(duplicateOrder.status), JSON.stringify(duplicateOrder.raw));

const adminAllOrders = await api("/api/orders/all", { token: buyerToken });
check("buyer cannot list all orders", adminAllOrders.status === 403, JSON.stringify(adminAllOrders.raw));
const adminOrders = await api("/api/orders/all", { token: adminToken });
check("admin lists all orders", adminOrders.status === 200 && adminOrders.body?.orders?.some((o) => o._id === orderId), JSON.stringify(adminOrders.body?.orders?.length));

const adminTransactions = await api("/api/admin/transactions", { token: adminToken });
check("admin transactions endpoint", adminTransactions.status === 200 && Array.isArray(adminTransactions.body), JSON.stringify(adminTransactions.body));
const adminReviews = await api("/api/admin/reviews", { token: adminToken });
check("admin reviews endpoint", adminReviews.status === 200 && adminReviews.body?.some((r) => r.orderId === orderId), JSON.stringify(adminReviews.body));
const adminApplications = await api("/api/admin/applications", { token: adminToken });
check("admin applications endpoint", adminApplications.status === 200 && adminApplications.body?.applications?.length === 1, JSON.stringify(adminApplications.body?.applications?.length));

const contact = await api("/api/contact", {
  method: "POST",
  body: { name: "Contact Tester", email: "contact@test.test", subject: "Help", message: "Hello there" },
});
check("contact message submitted", contact.status === 201 && !!contact.body?._id, JSON.stringify(contact.raw));

const newsletter = await api("/api/contact/newsletter", {
  method: "POST",
  body: { email: "newsletter@test.test" },
});
check("newsletter subscribed", [200, 201].includes(newsletter.status) && !!(newsletter.body?._id || newsletter.raw?.data?._id), `status=${newsletter.status} body=${JSON.stringify(newsletter.body)} raw=${JSON.stringify(newsletter.raw)}`);

const duplicateNewsletter = await api("/api/contact/newsletter", {
  method: "POST",
  body: { email: "newsletter@test.test" },
});
check("duplicate newsletter blocked", duplicateNewsletter.status === 409, JSON.stringify(duplicateNewsletter.raw));

const adminUsers = await api("/api/admin/users?limit=100", { token: adminToken });
check("admin users list", adminUsers.status === 200 && Array.isArray(adminUsers.body?.users) && adminUsers.body?.users?.some((u) => u.role === "admin"), JSON.stringify(adminUsers.body));

const searchedUsers = await api("/api/admin/users?search=Buyer", { token: adminToken });
check("admin user search", searchedUsers.status === 200 && searchedUsers.body?.users?.some((u) => u.name.includes("Buyer")), JSON.stringify(searchedUsers.body));

const promoted = await api(`/api/admin/users/${buyer2Id}/promote`, { method: "PATCH", token: adminToken });
check("admin promote user", promoted.status === 200 && promoted.body?.role === "seller" && promoted.body?.sellerStatus === "approved", JSON.stringify(promoted.raw));

const userReviews = await api(`/api/reviews/user/${buyer2Id}`, { token: buyer2Token });
check("user reviews endpoint", userReviews.status === 200 && userReviews.body?.some((r) => r._id === review.body?._id), JSON.stringify(userReviews.body));

const otherDelete = await api(`/api/reviews/${review.body?._id}`, { method: "DELETE", token: buyerToken });
check("non-owner cannot delete review", otherDelete.status === 403, JSON.stringify(otherDelete.raw));

const deleteOwnReview = await api(`/api/reviews/${review.body?._id}`, { method: "DELETE", token: buyer2Token });
check("buyer can delete own review", deleteOwnReview.status === 200, JSON.stringify(deleteOwnReview.raw));

const forbiddenDelete = await api(`/api/reviews/${review.body?._id}`, { method: "DELETE", token: adminToken });
check("deleted review cannot be deleted again", forbiddenDelete.status === 404, JSON.stringify(forbiddenDelete.raw));

server.close();
await mongod.stop();
console.log(failures === 0 ? "\nALL SMOKE TESTS PASSED" : `\n${failures} SMOKE TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);