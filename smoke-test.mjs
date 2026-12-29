import { MongoMemoryServer } from "mongodb-memory-server";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { createHash, createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import { createServer } from "node:http";

const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri();
process.env.MONGODB_DB_NAME = "greenbasket_test";
process.env.JWT_SECRET = "smoke-test-secret";
process.env.JWT_EXPIRES_IN = "1h";
process.env.FRONTEND_URL = "http://localhost:3000";
process.env.IMGBB_API_KEY = "smoke-test-imgbb-key";
process.env.NODE_ENV = "test";

const { connectDB, getDB, closeDB } = await import("./src/config/db.js");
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

const serverlessHandler = (await import("./api.js")).default;
const serverlessServer = createServer((req, res) => { void serverlessHandler(req, res); });
await new Promise((resolve) => serverlessServer.listen(0, "127.0.0.1", resolve));
const serverlessResponse = await fetch(`http://127.0.0.1:${serverlessServer.address().port}/api/health`);
check("serverless entrypoint initializes database and serves health route", serverlessResponse.status === 200, `status=${serverlessResponse.status}`);
await new Promise((resolve, reject) => serverlessServer.close((err) => err ? reject(err) : resolve()));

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

const invalidRegistration = await api("/api/auth/register", {
  method: "POST",
  body: {},
});
check(
  "registration returns a readable validation error",
  invalidRegistration.status === 400
    && invalidRegistration.raw?.message === "Name must be at least 2 characters",
  JSON.stringify(invalidRegistration.raw)
);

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
const invalidAuth = await api("/api/auth/me", { token: "not-a-valid-token" });
check("invalid token rejected", invalidAuth.status === 401, JSON.stringify(invalidAuth.raw));

const buyerReg = await register("Buyer Test", "buyer@test.test", "Buyer@123", "user");
check("buyer registration", buyerReg.status === 201, JSON.stringify(buyerReg.raw));
const buyerLogin = await login("buyer@test.test", "Buyer@123");
check("buyer login", !!buyerLogin, JSON.stringify(buyerLogin));
const buyerToken = buyerLogin?.token;

const legacyManagerRegistration = await register("Legacy Manager", "legacy-manager@test.test", "Legacy@123", "user");
await db.collection("users").updateOne(
  { email: "legacy-manager@test.test" },
  { $set: { role: "seller", sellerStatus: "pending" } }
);
const legacyManager = await login("legacy-manager@test.test", "Legacy@123");
const legacyApplication = await api("/api/seller-applications/apply", {
  method: "POST",
  token: legacyManager?.token,
  body: {
    businessName: "Legacy Manager Store",
    businessDescription: "Previously registered manager completing the application.",
    nidOrDocument: "legacy-test-document",
  },
});
const legacyManagerAfterApplication = await db.collection("users").findOne({ email: "legacy-manager@test.test" });
check(
  "legacy pending manager can complete a reviewable application",
  legacyApplication.status === 201
    && legacyManagerAfterApplication?.role === "user"
    && legacyManagerAfterApplication?.sellerStatus === "pending",
  JSON.stringify(legacyApplication.raw)
);
if (legacyApplication.body?._id) {
  await db.collection("sellerApplications").deleteOne({ _id: new ObjectId(legacyApplication.body._id) });
}
if (legacyManagerRegistration.body?.user?._id) {
  await db.collection("users").deleteOne({ _id: new ObjectId(legacyManagerRegistration.body.user._id) });
}

const sellerReg = await register("Seller Test", "seller@test.test", "Seller@123", "seller");
check(
  "manager-intent registration starts as a buyer",
  sellerReg.status === 201 && sellerReg.body?.user?.role === "user" && sellerReg.body?.user?.sellerStatus === null,
  JSON.stringify(sellerReg.body?.user)
);
const sellerLogin = await login("seller@test.test", "Seller@123");
check("manager applicant can sign in before review", !!sellerLogin, JSON.stringify(sellerLogin));
const sellerToken = sellerLogin?.token;

const authService = await import("./src/services/authService.js");
const originalFetch = globalThis.fetch;
const originalGoogleClientId = process.env.GOOGLE_CLIENT_ID;
const expectedGoogleClientId = "greenbasket-smoke-test-client";
let tokenInfoAudience = "another-google-client";
let tokenInfoRequests = 0;
let imageUploadRequests = 0;
process.env.GOOGLE_CLIENT_ID = expectedGoogleClientId;
globalThis.fetch = async (input, options) => {
  if (String(input).startsWith("https://api.imgbb.com/1/upload?")) {
    imageUploadRequests++;
    return new Response(JSON.stringify({
      success: true,
      data: { url: "https://images.example.test/greenbasket-profile.png" },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (String(input).startsWith("https://oauth2.googleapis.com/tokeninfo?")) {
    tokenInfoRequests++;
    return new Response(JSON.stringify({
      aud: tokenInfoAudience,
      email: "google-user@test.test",
      email_verified: true,
      name: "Google Test User",
      picture: "https://example.com/google-user.jpg",
      sub: "google-test-subject",
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  return originalFetch(input, options);
};

try {
  delete process.env.GOOGLE_CLIENT_ID;
  let missingGoogleConfig;
  try {
    await authService.googleLoginUser("missing-config-token");
  } catch (error) {
    missingGoogleConfig = error;
  }
  check(
    "Google login requires API client ID configuration",
    missingGoogleConfig?.statusCode === 503 && tokenInfoRequests === 0,
    missingGoogleConfig?.message
  );

  process.env.GOOGLE_CLIENT_ID = expectedGoogleClientId;
  let wrongAudienceError;
  try {
    await authService.googleLoginUser("wrong-audience-token");
  } catch (error) {
    wrongAudienceError = error;
  }
  check(
    "Google login rejects a token for another client",
    wrongAudienceError?.statusCode === 401 && tokenInfoRequests === 1,
    wrongAudienceError?.message
  );

  tokenInfoAudience = expectedGoogleClientId;
  const googleLogin = await authService.googleLoginUser("valid-google-token", "seller");
  check(
    "Google manager-intent sign-in remains a buyer until application review",
    googleLogin.user?.role === "user"
      && googleLogin.user?.sellerStatus === null
      && !!googleLogin.token,
    JSON.stringify(googleLogin.user)
  );

  const imageData = "data:image/png;base64,aGVsbG8=";
  const imageRegistration = await api("/api/auth/register", {
    method: "POST",
    body: {
      name: "Photo Test",
      email: "photo@test.test",
      password: "Photo@123",
      role: "user",
      profileImage: imageData,
    },
  });
  check(
    "registration uploads a profile image to ImgBB",
    imageRegistration.status === 201
      && imageRegistration.body?.user?.profileImage === "https://images.example.test/greenbasket-profile.png"
      && imageUploadRequests === 1,
    JSON.stringify(imageRegistration.raw)
  );
  const photoLogin = await login("photo@test.test", "Photo@123");
  check(
    "password login returns the uploaded profile photo",
    photoLogin?.user?.profileImage === "https://images.example.test/greenbasket-profile.png",
    JSON.stringify(photoLogin?.user)
  );

  const urlPhotoRegistration = await api("/api/auth/register", {
    method: "POST",
    body: {
      name: "URL Photo Test",
      email: "url-photo@test.test",
      password: "UrlPhoto@123",
      role: "user",
      profileImage: "https://images.example.test/url-profile.jpg",
    },
  });
  check(
    "registration accepts an HTTP photo URL without uploading",
    urlPhotoRegistration.status === 201
      && urlPhotoRegistration.body?.user?.profileImage === "https://images.example.test/url-profile.jpg"
      && imageUploadRequests === 1,
    JSON.stringify(urlPhotoRegistration.raw)
  );

  const profileImageUpdate = await api("/api/users/me", {
    method: "PUT",
    token: buyerToken,
    body: { profileImage: imageData },
  });
  check(
    "profile editing uploads a new photo to ImgBB",
    profileImageUpdate.status === 200
      && profileImageUpdate.body?.profileImage === "https://images.example.test/greenbasket-profile.png"
      && imageUploadRequests === 2,
    JSON.stringify(profileImageUpdate.raw)
  );

  const imageService = await import("./src/services/imageService.js");
  const originalImgBbKey = process.env.IMGBB_API_KEY;
  delete process.env.IMGBB_API_KEY;
  let imageConfigError;
  try {
    await imageService.resolveProfileImage(imageData);
  } catch (error) {
    imageConfigError = error;
  } finally {
    process.env.IMGBB_API_KEY = originalImgBbKey;
  }
  check("photo upload reports missing ImgBB configuration", imageConfigError?.statusCode === 503, imageConfigError?.message);
  let invalidImageUrlError;
  try {
    await imageService.resolveProfileImage("javascript:alert(1)");
  } catch (error) {
    invalidImageUrlError = error;
  }
  check("photo URL rejects non-HTTP schemes", invalidImageUrlError?.statusCode === 400, invalidImageUrlError?.message);
  let invalidImageError;
  try {
    await imageService.resolveProfileImage("data:image/svg+xml;base64,PHN2Zz4=");
  } catch (error) {
    invalidImageError = error;
  }
  check("photo upload rejects unsupported image formats", invalidImageError?.statusCode === 400, invalidImageError?.message);
} finally {
  globalThis.fetch = originalFetch;
  if (originalGoogleClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
  else process.env.GOOGLE_CLIENT_ID = originalGoogleClientId;
}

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
check("unapproved manager cannot create listing", rejectedListing.status === 403, JSON.stringify(rejectedListing));

const appResult = await api("/api/seller-applications/apply", {
  method: "POST",
  token: sellerToken,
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
const rejectApplication = await api(`/api/admin/applications/${appId}`, {
  method: "PATCH",
  token: adminToken,
  body: { status: "rejected" },
});
check("admin rejects a manager application", rejectApplication.status === 200, JSON.stringify(rejectApplication.raw));
const rejectedApplicant = await login("seller@test.test", "Seller@123");
check(
  "rejected applicant remains a buyer and can sign in",
  rejectedApplicant?.user?.role === "user" && rejectedApplicant?.user?.sellerStatus === "rejected",
  JSON.stringify(rejectedApplicant?.user)
);
const reapplication = await api("/api/seller-applications/apply", {
  method: "POST",
  token: rejectedApplicant?.token,
  body: {
    businessName: "Updated Test Store",
    businessDescription: "Updated application details for a neighborhood grocery.",
    nidOrDocument: "nid-test-updated",
  },
});
check("rejected manager can submit a new application", reapplication.status === 201 && reapplication.body?.status === "pending", JSON.stringify(reapplication.raw));
const pendingStats = await api("/api/dashboard/admin/stats", { token: adminToken });
check("admin metrics count submitted manager applications", pendingStats.status === 200 && pendingStats.body?.pendingSellers === 1, JSON.stringify(pendingStats.body?.pendingSellers));
const reviewApp = await api(`/api/admin/applications/${appId}`, {
  method: "PATCH",
  token: adminToken,
  body: { status: "approved" },
});
check("admin approves seller", reviewApp.status === 200, JSON.stringify(reviewApp.raw));
const approvedSeller = await login("seller@test.test", "Seller@123");
check("approved user became seller", approvedSeller?.user?.role === "seller" && approvedSeller?.user?.sellerStatus === "approved", JSON.stringify(approvedSeller?.user));

const categories = await api("/api/categories");
check("categories seeded", categories.status === 200 && categories.body?.length >= 6, JSON.stringify(categories.body?.length));
const categoryId = categories.body?.[0]?._id;

const approvedSellerToken = approvedSeller?.token;
const assignedStore = await api("/api/stores", {
  method: "POST",
  token: adminToken,
  body: {
    name: "Test Green Market",
    description: "Local grocery store",
    phone: "555-0100",
    address: "12 Market Street",
    city: "Dhaka",
    managerId: approvedSeller?.user?.userId,
  },
});
check("admin assigns approved manager to a store", assignedStore.status === 201 && !!assignedStore.body?._id, JSON.stringify(assignedStore.raw));
const storeId = assignedStore.body?._id;
const myStore = await api("/api/stores/mine", { token: approvedSellerToken });
check("store manager can view assigned store", myStore.status === 200 && myStore.body?._id === storeId, JSON.stringify(myStore.raw));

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
    title: "Fresh strawberries",
    description: "Sweet locally grown strawberries",
    categoryId,
    condition: "new",
    unit: "250 g",
    price: 5,
    discountPrice: 4.5,
    stock: 20,
    location: "Dhaka",
    images: ["https://example.com/strawberries.jpg"],
  },
});
check("store manager creates an available grocery product", created.status === 201 && created.body?.status === "approved" && created.body?.unit === "250 g", JSON.stringify(created.raw));
const listingId = created.body?._id;

const assignedManagerId = new ObjectId(sellerReg.body.user._id);
const previousStoreId = new ObjectId(storeId);
const replacementStoreId = new ObjectId();
await db.collection("users").updateOne({ _id: assignedManagerId }, { $set: { storeId: replacementStoreId } });
const crossStoreEdit = await api(`/api/products/${listingId}`, {
  method: "PUT",
  token: approvedSellerToken,
  body: { title: "Unauthorized product edit" },
});
const crossStoreDelete = await api(`/api/products/${listingId}`, {
  method: "DELETE",
  token: approvedSellerToken,
});
await db.collection("users").updateOne({ _id: assignedManagerId }, { $set: { storeId: previousStoreId } });
check("manager cannot edit a product outside the currently assigned store", crossStoreEdit.status === 403, JSON.stringify(crossStoreEdit.raw));
check("manager cannot delete a product outside the currently assigned store", crossStoreDelete.status === 403, JSON.stringify(crossStoreDelete.raw));

const imageFetch = globalThis.fetch;
let productImageUploadCount = 0;
let productImageUpdate;
try {
  globalThis.fetch = async (input, options) => {
    if (String(input).startsWith("https://api.imgbb.com/")) {
      productImageUploadCount++;
      return new Response(JSON.stringify({
        success: true,
        data: { display_url: "https://images.example.test/greenbasket-product.png" },
      }), { status: 200 });
    }
    return imageFetch(input, options);
  };
  productImageUpdate = await api(`/api/products/${listingId}`, {
    method: "PUT",
    token: approvedSellerToken,
    body: { images: ["data:image/png;base64,aGVsbG8="] },
  });
} finally {
  globalThis.fetch = imageFetch;
}
check(
  "manager product photo uploads through ImgBB",
  productImageUpdate.status === 200
    && productImageUpdate.body?.images?.[0] === "https://images.example.test/greenbasket-product.png"
    && productImageUploadCount === 1,
  JSON.stringify(productImageUpdate.raw)
);

const publicBefore = await api("/api/listings");
check("products are available through the listings compatibility route", publicBefore.status === 200 && publicBefore.body?.listings?.some((l) => l._id === listingId), JSON.stringify(publicBefore.body?.listings?.length));
const productsAlias = await api("/api/products?search=strawberries");
check("grocery products route returns store-scoped products", productsAlias.status === 200 && productsAlias.body?.listings?.some((l) => l._id === listingId && l.store?._id === storeId), JSON.stringify(productsAlias.raw));

const approveListing = await api(`/api/admin/listings/${listingId}`, {
  method: "PATCH",
  token: adminToken,
  body: { status: "approved", isFeatured: true },
});
check("admin can feature a grocery product", approveListing.status === 200, JSON.stringify(approveListing.raw));

const publicAfter = await api("/api/listings?search=strawberries");
check("approved grocery product is public", publicAfter.status === 200 && publicAfter.body?.listings?.some((l) => l._id === listingId), JSON.stringify(publicAfter.body?.listings?.length));
check("listing populated category", !!publicAfter.body?.listings?.[0]?.category?._id, JSON.stringify(publicAfter.body?.listings?.[0]?.category));
check("listing populated seller", !!publicAfter.body?.listings?.[0]?.seller?.name, JSON.stringify(publicAfter.body?.listings?.[0]?.seller));
const geminiKeyForTest = process.env.GEMINI_API_KEY;
const aiFetch = globalThis.fetch;
delete process.env.GEMINI_API_KEY;
const unconfiguredAi = await api("/api/ai/recommendations?q=strawberries", { token: buyer2Token });
check("assistant reports missing Gemini configuration", unconfiguredAi.status === 503, JSON.stringify(unconfiguredAi.raw));

let geminiRequestBody;
let geminiResponseStatus = 200;
process.env.GEMINI_API_KEY = "smoke-test-gemini-key";
globalThis.fetch = async (input, options) => {
  if (String(input).startsWith("https://generativelanguage.googleapis.com/")) {
    geminiRequestBody = JSON.parse(options.body);
    const responseBody = geminiResponseStatus === 200
      ? { candidates: [{ content: { parts: [{ text: "Try these locally stocked strawberries." }] } }] }
      : { error: { message: "Quota exceeded" } };
    return new Response(JSON.stringify(responseBody), { status: geminiResponseStatus });
  }
  return aiFetch(input, options);
};
try {
  const aiMatches = await api("/api/ai/recommendations?q=strawberries", { token: buyer2Token });
  check("Gemini assistant recommends matching real groceries", aiMatches.status === 200 && aiMatches.body?.listings?.some((item) => item._id === listingId) && aiMatches.body?.reply?.includes("strawberries"), JSON.stringify(aiMatches.raw));

  const availableStrawberries = await db.collection("listings").findOne({ _id: new ObjectId(listingId) });
  const pearAlternative = {
    title: "Sweet pears",
    description: "Fresh pears, a seasonal fruit option.",
    images: [],
    price: 3,
    discountPrice: null,
    unit: "each",
    stock: 5,
    isAvailable: true,
    categoryId: new ObjectId(categoryId),
    sellerId: assignedManagerId,
    storeId: previousStoreId,
    status: "approved",
    isFeatured: false,
    views: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const pearResult = await db.collection("listings").insertOne(pearAlternative);
  await db.collection("listings").updateOne({ _id: new ObjectId(listingId) }, { $set: { stock: 0, isAvailable: false } });
  const alternativeResponse = await api("/api/ai/chat", {
    method: "POST",
    token: buyer2Token,
    body: { message: "Suggest an alternative to strawberries that are out of stock." },
  });
  check(
    "AI assistant suggests in-stock alternatives from the same grocery category",
    alternativeResponse.status === 200
      && alternativeResponse.body?.listings?.some((item) => item._id === pearResult.insertedId.toString())
      && geminiRequestBody?.systemInstruction?.parts?.[0]?.text?.includes("Sweet pears"),
    JSON.stringify(alternativeResponse.raw)
  );
  await db.collection("listings").updateOne(
    { _id: new ObjectId(listingId) },
    { $set: { stock: availableStrawberries.stock, isAvailable: true } }
  );
  await db.collection("listings").deleteOne({ _id: pearResult.insertedId });

  const chatResponse = await api("/api/ai/chat", {
    method: "POST",
    token: buyer2Token,
    body: {
      message: "How much fruit should I buy for a week?",
      history: [{ sender: "user", text: "I am planning breakfast." }, { sender: "bot", text: "What fruit do you like?" }],
    },
  });
  check(
    "AI chat sends grocery history and catalogue guidance to Gemini",
    chatResponse.status === 200
      && geminiRequestBody?.contents?.length === 3
      && geminiRequestBody?.contents?.[1]?.role === "model"
      && geminiRequestBody?.systemInstruction?.parts?.[0]?.text?.includes("units and quantities"),
    JSON.stringify(chatResponse.raw)
  );

  geminiResponseStatus = 429;
  const limitedAi = await api("/api/ai/chat", {
    method: "POST",
    token: buyer2Token,
    body: { message: "Plan a grocery list" },
  });
  check("AI usage limits are returned as a clear API error", limitedAi.status === 429, JSON.stringify(limitedAi.raw));
} finally {
  globalThis.fetch = aiFetch;
  if (geminiKeyForTest) process.env.GEMINI_API_KEY = geminiKeyForTest;
  else delete process.env.GEMINI_API_KEY;
}

const emptyAiQuery = await api("/api/ai/recommendations?q=%20", { token: buyer2Token });
check("assistant rejects empty search terms", emptyAiQuery.status === 400, JSON.stringify(emptyAiQuery.raw));

const filtered = await api("/api/listings?minPrice=4&maxPrice=6&condition=new&sort=price-asc&page=1&limit=5");
check(
  "server-side filters/sort/pagination",
  filtered.status === 200
    && filtered.body?.listings?.some((l) => l._id === listingId && l.price === 5)
    && typeof filtered.body?.total === "number"
    && typeof filtered.body?.totalPages === "number",
  JSON.stringify(filtered.body)
);
const groceryFilters = await api(`/api/products?minPrice=4&maxPrice=6&categoryId=${categoryId}&page=1&limit=5`);
check("product search, category filter and pagination", groceryFilters.status === 200 && groceryFilters.body?.listings?.some((l) => l._id === listingId), JSON.stringify(groceryFilters.raw));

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

const cartAdd = await api("/api/cart/items", {
  method: "POST",
  token: buyer2Token,
  body: { productId: listingId, quantity: 2 },
});
check("buyer adds product quantity to persistent cart", cartAdd.status === 200 && cartAdd.body?.itemCount === 2 && cartAdd.body?.subtotal === 9, JSON.stringify(cartAdd.raw));
const cartRead = await api("/api/cart", { token: buyer2Token });
check("cart reload returns product details and delivery total", cartRead.status === 200 && cartRead.body?.items?.length === 1 && cartRead.body?.total === 13.99, JSON.stringify(cartRead.raw));

const order = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    paymentMethod: "stripe",
    shippingAddress: { name: "Buyer Two", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
  },
});
check("multi-item order snapshots cart prices and delivery", order.status === 201 && order.body?.amount === 13.99 && order.body?.items?.[0]?.quantity === 2, JSON.stringify(order.raw));
const adminOrderAttempt = await api("/api/orders", {
  method: "POST",
  token: adminToken,
  body: {
    paymentMethod: "cod",
    shippingAddress: { name: "Admin", phone: "1234", street: "1 Admin Street", city: "Dhaka", zip: "1200" },
  },
});
check("admin cannot place grocery orders", adminOrderAttempt.status === 403, JSON.stringify(adminOrderAttempt.raw));
const sellerOrderAttempt = await api("/api/orders", {
  method: "POST",
  token: approvedSellerToken,
  body: {
    paymentMethod: "cod",
    shippingAddress: { name: "Store Manager", phone: "1234", street: "1 Store Street", city: "Dhaka", zip: "1200" },
  },
});
check("store managers cannot place grocery orders", sellerOrderAttempt.status === 403, JSON.stringify(sellerOrderAttempt.raw));
const orderId = order.body?._id;
const buyerPendingStats = await api("/api/dashboard/buyer/stats", { token: buyer2Token });
check("buyer dashboard counts active orders", buyerPendingStats.status === 200 && buyerPendingStats.body?.pendingOrders === 1, JSON.stringify(buyerPendingStats.body));
const cartAfterOrder = await api("/api/cart", { token: buyer2Token });
check("Stripe order keeps cart until payment succeeds", cartAfterOrder.status === 200 && cartAfterOrder.body?.itemCount === 2, JSON.stringify(cartAfterOrder.raw));
const stockAfterOrder = await db.collection("listings").findOne({ _id: new ObjectId(listingId) });
check("order placement reserves available stock", stockAfterOrder?.stock === 18, JSON.stringify(stockAfterOrder?.stock));

const managerId = new ObjectId(approvedSeller?.user?.userId);
const manager = await db.collection("users").findOne({ _id: managerId });
const unrelatedStoreId = new ObjectId();
await db.collection("users").updateOne({ _id: managerId }, { $set: { storeId: unrelatedStoreId } });
const wrongStoreOrders = await api("/api/orders/seller", { token: approvedSellerToken });
const wrongStoreUpdate = await api(`/api/orders/${orderId}/status`, {
  method: "PATCH",
  token: approvedSellerToken,
  body: { status: "confirmed" },
});
await db.collection("users").updateOne({ _id: managerId }, { $set: { storeId: new ObjectId(storeId) } });
check("manager cannot update orders outside the assigned store", wrongStoreUpdate.status === 403, JSON.stringify(wrongStoreUpdate.raw));
check("manager cannot view orders outside the currently assigned store", wrongStoreOrders.status === 200 && wrongStoreOrders.body?.orders?.length === 0, JSON.stringify(wrongStoreOrders.body));

const stripeKeyForTest = process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_SECRET_KEY;
const checkout = await api("/api/payments/checkout", { method: "POST", token: buyer2Token, body: { orderId } });
check("checkout fails clearly without Stripe key", checkout.status === 500, JSON.stringify(checkout.raw));
if (stripeKeyForTest) process.env.STRIPE_SECRET_KEY = stripeKeyForTest;
const orderAfterFailedCheckout = await api(`/api/orders/${orderId}`, { token: buyer2Token });
check("failed checkout leaves order pending/unpaid", orderAfterFailedCheckout.body?.status === "pending" && orderAfterFailedCheckout.body?.paymentStatus === "unpaid", JSON.stringify(orderAfterFailedCheckout.body));

const prematureConfirm = await api(`/api/orders/${orderId}/status`, {
  method: "PATCH",
  token: approvedSellerToken,
  body: { status: "confirmed" },
});
check("store manager cannot confirm an unpaid Stripe order", prematureConfirm.status === 409, JSON.stringify(prematureConfirm.raw));

const pendingApplicantRegistration = await register("Pending Manager", "pending-manager@test.test", "Pending@123", "seller");
const pendingApplicant = await login("pending-manager@test.test", "Pending@123");
const pendingApplication = await api("/api/seller-applications/apply", {
  method: "POST",
  token: pendingApplicant?.token,
  body: {
    businessName: "Pending Manager Store",
    businessDescription: "A manager application used for order access checks.",
    nidOrDocument: "pending-test-document",
  },
});
check("pending manager application is recorded", pendingApplication.status === 201, JSON.stringify(pendingApplication.raw));

await db.collection("orders").updateOne(
  { _id: new ObjectId(orderId) },
  { $set: { status: "confirmed", paymentStatus: "paid", updatedAt: new Date() } }
);

const forbiddenOrder = await api(`/api/orders/${orderId}`, { token: pendingApplicant?.token });
check("pending manager cannot view a store order", forbiddenOrder.status === 403, JSON.stringify(forbiddenOrder.raw));
await db.collection("sellerApplications").deleteOne({ _id: new ObjectId(pendingApplication.body?._id) });
await db.collection("users").deleteOne({ _id: new ObjectId(pendingApplicantRegistration.body?.user?._id) });

const sellerOrders = await api("/api/orders/seller", { token: approvedSellerToken });
check("seller sees own sales", sellerOrders.status === 200 && sellerOrders.body?.orders?.some((o) => o._id === orderId), JSON.stringify(sellerOrders.body?.orders?.length));

const prepare = await api(`/api/orders/${orderId}/status`, { method: "PATCH", token: approvedSellerToken, body: { status: "preparing" } });
check("store manager starts preparing order", prepare.status === 200 && prepare.body?.status === "preparing", JSON.stringify(prepare.raw));
const dispatch = await api(`/api/orders/${orderId}/status`, { method: "PATCH", token: approvedSellerToken, body: { status: "out_for_delivery" } });
check("store manager dispatches order", dispatch.status === 200 && dispatch.body?.status === "out_for_delivery", JSON.stringify(dispatch.raw));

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
check(
  "buyer aggregation stats include completion and cancellation counts",
  buyerStats.status === 200
    && buyerStats.body?.totalOrders === 1
    && buyerStats.body?.totalAmountSpent === 13.99
    && buyerStats.body?.pendingOrders === 0
    && buyerStats.body?.completedOrders === 1
    && buyerStats.body?.cancelledOrders === 0,
  JSON.stringify(buyerStats.body)
);

const sellerStats = await api("/api/dashboard/seller/stats", { token: approvedSellerToken });
check(
  "seller aggregation stats are scoped to the assigned store",
  sellerStats.status === 200
    && sellerStats.body?.totalListings === 1
    && sellerStats.body?.availableProducts === 1
    && sellerStats.body?.totalOrders === 1
    && sellerStats.body?.completedOrders === 1
    && sellerStats.body?.totalSales === 13.99
    && sellerStats.body?.recentOrders?.length === 1,
  JSON.stringify(sellerStats.body)
);

const adminStats = await api("/api/dashboard/admin/stats", { token: adminToken });
check(
  "admin aggregation stats include marketplace counts and paid revenue",
  adminStats.status === 200
    && adminStats.body?.totalUsers >= 3
    && adminStats.body?.totalCustomers >= 2
    && adminStats.body?.totalStoreManagers === 1
    && adminStats.body?.totalProducts === 1
    && adminStats.body?.totalOrders === 1
    && adminStats.body?.pendingOrders === 0
    && adminStats.body?.deliveredOrders === 1
    && adminStats.body?.totalRevenue === 13.99,
  JSON.stringify(adminStats.body)
);

const codOrder = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    paymentMethod: "cod",
    shippingAddress: { name: "Buyer Two", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
  },
});
check("cash-on-delivery order is placed from the cart", codOrder.status === 201 && codOrder.body?.paymentMethod === "cod", JSON.stringify(codOrder.raw));
const stripeCheckoutForCod = await api("/api/payments/checkout", {
  method: "POST",
  token: buyer2Token,
  body: { orderId: codOrder.body?._id },
});
check(
  "cash-on-delivery orders cannot start Stripe checkout",
  stripeCheckoutForCod.status === 400
    && stripeCheckoutForCod.raw?.message === "This order is not configured for Stripe payment",
  JSON.stringify(stripeCheckoutForCod.raw)
);
const stripeCancelForCod = await api("/api/payments/cancel", {
  method: "POST",
  token: buyer2Token,
  body: { orderId: codOrder.body?._id },
});
check("Stripe cancellation cannot target a cash-on-delivery order", stripeCancelForCod.status === 400, JSON.stringify(stripeCancelForCod.raw));
const cartAfterCod = await api("/api/cart", { token: buyer2Token });
check("successful COD order clears the cart", cartAfterCod.status === 200 && cartAfterCod.body?.itemCount === 0, JSON.stringify(cartAfterCod.raw));
const codPaymentId = codOrder.body?._id?.toString();
const codPayment = await db.collection("payments").findOne({ orderId: codPaymentId, method: "cod" });
check("COD order creates an unpaid transaction record", codPayment?.status === "pending" && codPayment?.amount === codOrder.body?.amount, JSON.stringify(codPayment));
await api(`/api/orders/${codPaymentId}/status`, { method: "PATCH", token: approvedSellerToken, body: { status: "confirmed" } });
await api(`/api/orders/${codPaymentId}/status`, { method: "PATCH", token: approvedSellerToken, body: { status: "preparing" } });
await api(`/api/orders/${codPaymentId}/status`, { method: "PATCH", token: approvedSellerToken, body: { status: "out_for_delivery" } });
const codDelivery = await api(`/api/orders/${codPaymentId}/status`, {
  method: "PATCH",
  token: buyer2Token,
  body: { status: "delivered" },
});
const paidCodPayment = await db.collection("payments").findOne({ orderId: codPaymentId, method: "cod" });
check(
  "COD delivery marks its transaction paid with a transaction ID",
  codDelivery.status === 200
    && codDelivery.body?.paymentStatus === "paid"
    && paidCodPayment?.status === "paid"
    && paidCodPayment?.transactionId === `COD-${codPaymentId}`
    && !!paidCodPayment?.paidAt,
  JSON.stringify({ order: codDelivery.body, payment: paidCodPayment })
);
const cartForCancellation = await api("/api/cart/items", {
  method: "POST",
  token: buyer2Token,
  body: { productId: listingId, quantity: 2 },
});
const cancellableOrder = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    paymentMethod: "cod",
    shippingAddress: { name: "Buyer Two", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
  },
});
check("COD order can be created for cancellation test", cartForCancellation.status === 200 && cancellableOrder.status === 201, JSON.stringify(cancellableOrder.raw));
const stockBeforeCancellation = await db.collection("listings").findOne({ _id: new ObjectId(listingId) });
const cancelOrder = await api(`/api/orders/${cancellableOrder.body?._id}/status`, {
  method: "PATCH",
  token: buyer2Token,
  body: { status: "cancelled" },
});
const stockAfterCancellation = await db.collection("listings").findOne({ _id: new ObjectId(listingId) });
const cancelledCodPayment = await db.collection("payments").findOne({ orderId: cancellableOrder.body?._id?.toString(), method: "cod" });
check("cancelling an unpaid order restores reserved stock", cancelOrder.status === 200 && stockBeforeCancellation?.stock === 14 && stockAfterCancellation?.stock === 16, JSON.stringify({ status: cancelOrder.status, before: stockBeforeCancellation?.stock, after: stockAfterCancellation?.stock }));
check("cancelling an unpaid COD order updates its transaction", cancelledCodPayment?.status === "cancelled", JSON.stringify(cancelledCodPayment));
const lastUnitProduct = await api("/api/products", {
  method: "POST",
  token: approvedSellerToken,
  body: {
    title: "Last unit test product",
    description: "Used to verify product availability after stock changes.",
    categoryId,
    unit: "each",
    price: 2,
    stock: 1,
  },
});
const lastUnitId = lastUnitProduct.body?._id;
await api("/api/cart/items", { method: "POST", token: buyer2Token, body: { productId: lastUnitId, quantity: 1 } });
const lastUnitOrder = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    paymentMethod: "cod",
    shippingAddress: { name: "Buyer Two", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
  },
});
const outOfStockProduct = await db.collection("listings").findOne({ _id: new ObjectId(lastUnitId) });
check("reserving the last unit marks product unavailable", lastUnitOrder.status === 201 && outOfStockProduct?.stock === 0 && outOfStockProduct?.isAvailable === false, JSON.stringify(outOfStockProduct));
const lastUnitCancel = await api(`/api/orders/${lastUnitOrder.body?._id}/status`, {
  method: "PATCH",
  token: buyer2Token,
  body: { status: "cancelled" },
});
const restockedProduct = await db.collection("listings").findOne({ _id: new ObjectId(lastUnitId) });
check("restoring the last unit marks product available", lastUnitCancel.status === 200 && restockedProduct?.stock === 1 && restockedProduct?.isAvailable === true, JSON.stringify(restockedProduct));
const emptyCartOrder = await api("/api/orders", {
  method: "POST",
  token: buyer2Token,
  body: {
    paymentMethod: "cod",
    shippingAddress: { name: "Buyer Two", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
  },
});
check("checkout rejects an empty cart", emptyCartOrder.status === 400, JSON.stringify(emptyCartOrder.raw));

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

const stripeBuyerRegistration = await register("Stripe Buyer", "stripe-buyer@test.test", "StripeBuyer@123", "user");
const stripeBuyer = await login("stripe-buyer@test.test", "StripeBuyer@123");
const stripeBuyerToken = stripeBuyer?.token;
check("Stripe buyer can register and sign in", stripeBuyerRegistration.status === 201 && !!stripeBuyerToken, JSON.stringify(stripeBuyerRegistration.raw));

const Stripe = (await import("stripe")).default;
const originalStripeHttpClientFactory = Stripe._platformFunctions.createDefaultHttpClient;
const originalStripeSecret = process.env.STRIPE_SECRET_KEY;
const stripeSessions = new Map();
let stripeCreateCalls = 0;
let stripeRetrieveCalls = 0;
let stripeExpireCalls = 0;
let stripePaymentMethodsValid = false;
const stripeResponse = (status, data) => ({
  getStatusCode: () => status,
  getHeaders: () => ({ "request-id": `req_smoke_${stripeCreateCalls}_${stripeRetrieveCalls}_${stripeExpireCalls}` }),
  toJSON: async () => structuredClone(data),
});
const fakeStripeHttpClient = {
  getClientName: () => "GreenBasketSmokeTest",
  makeRequest: async (_host, _port, path, method, _headers, requestData) => {
    const requestPath = path.split("?")[0];
    if (method === "POST" && requestPath === "/v1/checkout/sessions") {
      stripeCreateCalls++;
      const params = new URLSearchParams(typeof requestData === "string" ? requestData : "");
      stripePaymentMethodsValid =
        params.get("allowed_payment_method_types[0]") === "card"
        && !params.has("payment_method_types[0]")
        && params.get("line_items[0][price_data][currency]") === "bdt";
      let amountTotal = 0;
      for (let index = 0; params.has(`line_items[${index}][price_data][unit_amount]`); index++) {
        amountTotal += Number(params.get(`line_items[${index}][price_data][unit_amount]`))
          * Number(params.get(`line_items[${index}][quantity]`));
      }
      const id = `cs_test_greenbasket_${stripeCreateCalls}`;
      const session = {
        id,
        object: "checkout.session",
        url: `https://checkout.stripe.com/c/pay/${id}`,
        status: "open",
        payment_status: "unpaid",
        amount_total: amountTotal,
        currency: "bdt",
        client_reference_id: params.get("client_reference_id"),
        metadata: {
          orderId: params.get("metadata[orderId]"),
          buyerId: params.get("metadata[buyerId]"),
          listingId: params.get("metadata[listingId]"),
        },
      };
      stripeSessions.set(id, session);
      return stripeResponse(200, session);
    }

    const expireMatch = requestPath.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/);
    if (method === "POST" && expireMatch) {
      stripeExpireCalls++;
      const session = stripeSessions.get(expireMatch[1]);
      if (!session) return stripeResponse(404, { error: { message: "Unknown checkout session" } });
      session.status = "expired";
      return stripeResponse(200, session);
    }

    const retrieveMatch = requestPath.match(/^\/v1\/checkout\/sessions\/([^/]+)$/);
    if (method === "GET" && retrieveMatch) {
      stripeRetrieveCalls++;
      const session = stripeSessions.get(retrieveMatch[1]);
      return session
        ? stripeResponse(200, session)
        : stripeResponse(404, { error: { message: "Unknown checkout session" } });
    }

    return stripeResponse(404, { error: { message: `Unexpected Stripe request: ${method} ${requestPath}` } });
  },
};
Stripe._platformFunctions.createDefaultHttpClient = () => fakeStripeHttpClient;
process.env.STRIPE_SECRET_KEY = "sk_test_greenbasket_mock_only";
try {
  const stripeCart = await api("/api/cart/items", {
    method: "POST",
    token: stripeBuyerToken,
    body: { productId: listingId, quantity: 1 },
  });
  const stripeOrderResponse = await api("/api/orders", {
    method: "POST",
    token: stripeBuyerToken,
    body: {
      paymentMethod: "stripe",
      shippingAddress: { name: "Stripe Buyer", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
    },
  });
  const stripeOrderId = stripeOrderResponse.body?._id;
  check("Stripe order created with a populated basket", stripeCart.status === 200 && stripeOrderResponse.status === 201, JSON.stringify(stripeOrderResponse.raw));

  const stripeCheckout = await api("/api/payments/checkout", {
    method: "POST",
    token: stripeBuyerToken,
    body: { orderId: stripeOrderId },
  });
  let sessionId = stripeCheckout.body?.sessionId;
  const stripeOrderAmount = stripeOrderResponse.body?.amount;
  const fixtureSession = stripeSessions.get(sessionId);
  check(
    "Stripe checkout uses order total in cents and returns a hosted URL",
    stripeCheckout.status === 201
      && !!stripeCheckout.body?.url
      && stripePaymentMethodsValid
      && fixtureSession?.amount_total === Math.round(stripeOrderAmount * 100)
      && fixtureSession?.currency === "bdt"
      && fixtureSession?.metadata?.orderId === stripeOrderId,
    JSON.stringify(stripeCheckout.raw)
  );

  const reusedCheckout = await api("/api/payments/checkout", {
    method: "POST",
    token: stripeBuyerToken,
    body: { orderId: stripeOrderId },
  });
  check(
    "retry reuses the open Stripe session",
    reusedCheckout.status === 201 && reusedCheckout.body?.sessionId === sessionId && stripeCreateCalls === 1,
    JSON.stringify(reusedCheckout.raw)
  );

  fixtureSession.currency = "usd";
  const replacedLegacyCheckout = await api("/api/payments/checkout", {
    method: "POST",
    token: stripeBuyerToken,
    body: { orderId: stripeOrderId },
  });
  const replacementSessionId = replacedLegacyCheckout.body?.sessionId;
  const replacementSession = stripeSessions.get(replacementSessionId);
  check(
    "retry replaces an open checkout session with the wrong currency",
    replacedLegacyCheckout.status === 201
      && replacementSessionId !== sessionId
      && stripeSessions.get(sessionId)?.status === "expired"
      && replacementSession?.currency === "bdt",
    JSON.stringify(replacedLegacyCheckout.raw)
  );
  sessionId = replacementSessionId;

  const retrievesBeforeUnauthorizedVerify = stripeRetrieveCalls;
  const unauthorizedVerify = await api("/api/payments/verify", {
    method: "POST",
    token: buyerToken,
    body: { sessionId },
  });
  check(
    "another buyer cannot verify or retrieve the Stripe session",
    unauthorizedVerify.status === 403 && stripeRetrieveCalls === retrievesBeforeUnauthorizedVerify,
    JSON.stringify(unauthorizedVerify.raw)
  );

  const paidStripeSession = stripeSessions.get(sessionId);
  paidStripeSession.status = "complete";
  paidStripeSession.payment_status = "paid";
  const verifiedStripePayment = await api("/api/payments/verify", {
    method: "POST",
    token: stripeBuyerToken,
    body: { sessionId },
  });
  check(
    "successful Stripe verification marks the order paid and clears the basket",
    verifiedStripePayment.status === 200
      && verifiedStripePayment.body?.payment?.status === "paid"
      && verifiedStripePayment.body?.order?.paymentStatus === "paid"
      && (await api("/api/cart", { token: stripeBuyerToken })).body?.itemCount === 0,
    JSON.stringify(verifiedStripePayment.raw)
  );
  const retrievesBeforeRepeatVerify = stripeRetrieveCalls;
  const repeatVerify = await api("/api/payments/verify", {
    method: "POST",
    token: stripeBuyerToken,
    body: { sessionId },
  });
  check(
    "repeated Stripe verification is idempotent",
    repeatVerify.status === 200 && repeatVerify.body?.payment?.status === "paid" && stripeRetrieveCalls === retrievesBeforeRepeatVerify,
    JSON.stringify(repeatVerify.raw)
  );

  await api("/api/cart/items", {
    method: "POST",
    token: stripeBuyerToken,
    body: { productId: listingId, quantity: 1 },
  });
  const switchOrderResponse = await api("/api/orders", {
    method: "POST",
    token: stripeBuyerToken,
    body: {
      paymentMethod: "stripe",
      shippingAddress: { name: "Stripe Buyer", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
    },
  });
  const switchOrderId = switchOrderResponse.body?._id;
  const switchCheckout = await api("/api/payments/checkout", {
    method: "POST",
    token: stripeBuyerToken,
    body: { orderId: switchOrderId },
  });
  const switchSessionId = switchCheckout.body?.sessionId;
  const cancelStripeCheckout = await api("/api/payments/cancel", {
    method: "POST",
    token: stripeBuyerToken,
    body: { orderId: switchOrderId },
  });
  const retainedStripeCart = await api("/api/cart", { token: stripeBuyerToken });
  check(
    "cancelling Stripe expires its session and retains the basket",
    switchCheckout.status === 201
      && cancelStripeCheckout.status === 200
      && stripeSessions.get(switchSessionId)?.status === "expired"
      && retainedStripeCart.body?.itemCount === 1,
    JSON.stringify(cancelStripeCheckout.raw)
  );
  const switchedToCod = await api("/api/orders", {
    method: "POST",
    token: stripeBuyerToken,
    body: {
      paymentMethod: "cod",
      shippingAddress: { name: "Stripe Buyer", phone: "1234", street: "12 Market Street", city: "Dhaka", zip: "1200" },
    },
  });
  check(
    "buyer can place a COD order after cancelling Stripe",
    switchedToCod.status === 201 && switchedToCod.body?.paymentMethod === "cod",
    JSON.stringify(switchedToCod.raw)
  );
} finally {
  Stripe._platformFunctions.createDefaultHttpClient = originalStripeHttpClientFactory;
  if (originalStripeSecret) process.env.STRIPE_SECRET_KEY = originalStripeSecret;
  else delete process.env.STRIPE_SECRET_KEY;
}

const mailEnvironmentKeys = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "SMTP_SECURE"];
const previousMailEnvironment = Object.fromEntries(mailEnvironmentKeys.map((key) => [key, process.env[key]]));
mailEnvironmentKeys.forEach((key) => delete process.env[key]);
const mailConfigRequired = await api("/api/auth/forgot-password", {
  method: "POST",
  body: { email: "buyer@test.test" },
});
check("password recovery reports missing SMTP configuration", mailConfigRequired.status === 503, JSON.stringify(mailConfigRequired.raw));

process.env.SMTP_HOST = "smtp.test.invalid";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "test-user";
process.env.SMTP_PASSWORD = "test-password";
process.env.SMTP_FROM = "GreenBasket Test <no-reply@test.invalid>";
const originalCreateTransport = nodemailer.createTransport;
const deliveredResetEmails = [];
let failResetEmailDelivery = false;
nodemailer.createTransport = () => ({
  sendMail: async (message) => {
    if (failResetEmailDelivery) throw new Error("mock SMTP delivery failure");
    deliveredResetEmails.push(message);
    return { messageId: `reset-email-${deliveredResetEmails.length}` };
  },
});
try {
  const invalidForgotEmail = await api("/api/auth/forgot-password", {
    method: "POST",
    body: { email: "not-an-email" },
  });
  check("password recovery validates email input", invalidForgotEmail.status === 400, JSON.stringify(invalidForgotEmail.raw));

  const unknownEmailReset = await api("/api/auth/forgot-password", {
    method: "POST",
    body: { email: "unknown@test.test" },
  });
  const knownEmailReset = await api("/api/auth/forgot-password", {
    method: "POST",
    body: { email: " Buyer@Test.Test " },
  });
  const throttledReset = await api("/api/auth/forgot-password", {
    method: "POST",
    body: { email: "buyer@test.test" },
  });
  check(
    "password reset requests do not reveal whether an account exists and are throttled",
    unknownEmailReset.status === 202
      && knownEmailReset.status === 202
      && unknownEmailReset.raw?.message === knownEmailReset.raw?.message
      && throttledReset.raw?.message === knownEmailReset.raw?.message
      && deliveredResetEmails.length === 1,
    JSON.stringify({ unknown: unknownEmailReset.raw, known: knownEmailReset.raw, throttled: throttledReset.raw })
  );

  const resetLink = deliveredResetEmails[0]?.text.match(/https?:\/\/[^\s]+/)?.[0];
  const resetToken = resetLink ? new URL(resetLink).searchParams.get("token") : null;
  const invalidNewPassword = await api("/api/auth/reset-password", {
    method: "POST",
    body: { token: resetToken, password: "weak" },
  });
  check("password reset enforces the account password policy", invalidNewPassword.status === 400 && !!resetToken, JSON.stringify(invalidNewPassword.raw));

  const completePasswordReset = await api("/api/auth/reset-password", {
    method: "POST",
    body: { token: resetToken, password: "Buyer@456" },
  });
  const replayedPasswordReset = await api("/api/auth/reset-password", {
    method: "POST",
    body: { token: resetToken, password: "Buyer@789" },
  });
  const invalidatedSession = await api("/api/auth/me", { token: buyerToken });
  const oldPasswordLogin = await api("/api/auth/login", {
    method: "POST",
    body: { email: "buyer@test.test", password: "Buyer@123" },
  });
  const resetPasswordLogin = await login("buyer@test.test", "Buyer@456");
  const resetSession = await api("/api/auth/me", { token: resetPasswordLogin?.token });
  check(
    "password reset is one-time, invalidates old sessions, and accepts the new password",
    completePasswordReset.status === 200
      && replayedPasswordReset.status === 400
      && invalidatedSession.status === 401
      && oldPasswordLogin.status === 401
      && !!resetPasswordLogin
      && resetSession.status === 200,
    JSON.stringify({
      completed: completePasswordReset.raw,
      replay: replayedPasswordReset.raw,
      oldSession: invalidatedSession.raw,
      oldPassword: oldPasswordLogin.raw,
      newSession: resetSession.raw,
    })
  );

  const expiredRequest = await api("/api/auth/forgot-password", {
    method: "POST",
    body: { email: "buyer2@test.test" },
  });
  const expiredResetLink = deliveredResetEmails[1]?.text.match(/https?:\/\/[^\s]+/)?.[0];
  const expiredResetToken = expiredResetLink ? new URL(expiredResetLink).searchParams.get("token") : null;
  if (expiredResetToken) {
    const expiredTokenHash = createHash("sha256").update(expiredResetToken).digest("hex");
    await db.collection("passwordResetRequests").updateOne(
      { tokenHash: expiredTokenHash },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );
  }
  const expiredPasswordReset = await api("/api/auth/reset-password", {
    method: "POST",
    body: { token: expiredResetToken, password: "Buyer2@456" },
  });
  check(
    "expired password reset links are rejected",
    expiredRequest.status === 202 && !!expiredResetToken && expiredPasswordReset.status === 400,
    JSON.stringify(expiredPasswordReset.raw)
  );

  failResetEmailDelivery = true;
  const failedEmailReset = await api("/api/auth/forgot-password", {
    method: "POST",
    body: { email: "admin@greenbasket.test" },
  });
  const failedEmailHash = createHmac("sha256", process.env.JWT_SECRET).update("admin@greenbasket.test").digest("hex");
  const failedEmailToken = await db.collection("passwordResetRequests").findOne({ emailHash: failedEmailHash });
  check(
    "email delivery failure is surfaced and its unused reset token is removed",
    failedEmailReset.status === 503 && !failedEmailToken,
    JSON.stringify(failedEmailReset.raw)
  );
} finally {
  nodemailer.createTransport = originalCreateTransport;
  for (const key of mailEnvironmentKeys) {
    if (previousMailEnvironment[key] === undefined) delete process.env[key];
    else process.env[key] = previousMailEnvironment[key];
  }
}

await closeDB();
const databaseUnavailable = await api("/api/auth/me", { token: adminToken });
check("database errors are not reported as invalid tokens", databaseUnavailable.status === 500, JSON.stringify(databaseUnavailable.raw));
server.close();
await mongod.stop();
console.log(failures === 0 ? "\nALL SMOKE TESTS PASSED" : `\n${failures} SMOKE TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);