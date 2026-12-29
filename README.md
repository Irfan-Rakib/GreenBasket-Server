# GreenBasket Backend API

Express API for the GreenBasket grocery marketplace. It handles authentication, store and product management, carts, orders, payments, dashboards, and the grocery assistant.

## Live API

The API is deployed at [greenbasket-server-mu.vercel.app](https://greenbasket-server-mu.vercel.app). Check its [health endpoint](https://greenbasket-server-mu.vercel.app/api/health).

## Architecture

```text
Next.js client ── HTTP/JSON + JWT ──> Express API ──> MongoDB
                                           ├───────> Stripe Checkout
                                           ├───────> Gemini API
                                           ├───────> ImgBB
                                           └───────> SMTP provider
```

The API is an independent Node.js project. Start it from `app/`; the frontend is maintained separately in [`web/`](../web/README.md).

## Stack

- Node.js 20.19+
- Express 5 (ES modules)
- MongoDB native driver
- JWT authentication and bcrypt password hashing
- Stripe Checkout and cash on delivery
- Product, cart, and order amounts use Bangladeshi taka (BDT); Stripe Checkout requests BDT without converting existing product price values.
- Gemini grocery assistant and ImgBB image uploads

## Source layout

| Path               | Responsibility                                                    |
| ------------------ | ----------------------------------------------------------------- |
| `src/server.js`    | Local Express startup, MongoDB connection, and category bootstrap |
| `api.js`           | Vercel serverless handler                                         |
| `src/routes/`      | HTTP route definitions and authentication/role guards             |
| `src/controllers/` | Request validation and response handling                          |
| `src/services/`    | MongoDB queries and business rules                                |
| `src/models/`      | Collection names and indexes                                      |

## Run locally

From the project root, use a terminal for the server:

```powershell
cd app
npm install
```

Create `app/.env` and configure the values below. The database URI and database name have local defaults, but set both explicitly for production. Do not copy credentials from an example or commit this file.

Minimal local configuration:

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB_NAME=greenbasket
JWT_SECRET=replace-with-a-unique-random-secret
FRONTEND_URL=http://localhost:3000
PORT=8000
```

The values above are placeholders for local development. Use a unique, high-entropy `JWT_SECRET` and your own MongoDB URI.

| Variable                                                 | Required              | Purpose                                                                            |
| -------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `MONGODB_URI`                                            | Production            | MongoDB connection string; defaults to local MongoDB                               |
| `MONGODB_DB_NAME`                                        | Production            | Database name; defaults to `greenbasket` (`MONGODB_DATABASE` is also supported)    |
| `JWT_SECRET`                                             | Yes                   | Secret used to sign API access tokens                                              |
| `FRONTEND_URL`                                           | Stripe and production | Frontend origin for CORS and Stripe redirects; use `http://localhost:3000` locally |
| `PORT`                                                   | No                    | API port; defaults to `8000`                                                       |
| `JWT_EXPIRES_IN`                                         | No                    | Token lifetime; defaults to `7d`                                                   |
| `STRIPE_SECRET_KEY`                                      | Stripe payments       | Stripe secret key for hosted Checkout                                              |
| `GEMINI_API_KEY`                                         | Express AI routes     | Gemini key for this API's `/api/ai/*` endpoints; the website chat uses the key configured in `web/` |
| `IMGBB_API_KEY`                                          | Image uploads         | Enables profile and product photo uploads; image URLs work without it              |
| `SMTP_HOST`, `SMTP_FROM`                                 | Password reset email  | SMTP server and sender address                                                     |
| `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | No                    | Optional SMTP connection settings; port `587` is the default                       |
| `GOOGLE_CLIENT_ID`                                       | Google sign-in        | OAuth client ID used to verify Google credentials                                  |

Keep secrets in environment variables. Use test credentials for local payment testing and never put server secrets in frontend variables.

Start the API:

```powershell
npm run dev
```

The API listens on `http://localhost:8000` by default. On startup it connects to MongoDB and ensures default grocery categories exist.

## Commands

| Command        | Description                                           |
| -------------- | ----------------------------------------------------- |
| `npm run dev`  | Start the API with Nodemon                            |
| `npm start`    | Start the API with Node                               |
| `npm run seed` | Upsert development admin, buyer, and manager accounts |
| `npm test`     | Run the MongoDB-memory-server smoke suite             |

The seed command prints development credentials. Use these only locally; replace or remove the seeded accounts before deploying.
It creates users but does not create a store or products. Default categories are ensured when the API starts. An administrator must assign a store to the approved manager account before it can manage inventory.

## Testing

Run the smoke suite from `app/`:

```powershell
npm test
```

The suite uses `mongodb-memory-server` and mocks external provider calls; it does not perform real Stripe charges, send email, or require live Gemini/ImgBB keys.

## API reference

All endpoints use the `/api` prefix. Protected endpoints accept `Authorization: Bearer <token>`.

| Method and route                                                              | Access                | Purpose                                                             |
| ----------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------- |
| `GET /api/health`                                                             | Public                | Health check                                                        |
| `POST /api/auth/register`, `POST /api/auth/login`                             | Public                | Create an account or sign in                                        |
| `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`             | Public                | Request and complete a password reset                               |
| `GET /api/products`                                                           | Public                | Search, filter, sort, and paginate active products                  |
| `GET /api/stores`                                                             | Public                | Browse active stores                                                |
| `GET /api/cart`, `/api/cart/items`                                            | Customer              | Read and update the persistent cart                                 |
| `POST /api/orders`                                                            | Customer              | Place an order from the cart                                        |
| `GET /api/orders`                                                             | Customer              | Read the signed-in customer's orders                                |
| `GET /api/orders/seller`                                                      | Approved manager      | Read orders for the assigned store                                  |
| `POST /api/payments/checkout`, `/api/payments/verify`, `/api/payments/cancel` | Customer              | Create, verify, or cancel Stripe Checkout                           |
| `GET /api/dashboard/{admin,seller,buyer}/stats`                               | Role-specific         | Read live dashboard analytics                                       |
| `POST /api/ai/chat`, `GET /api/ai/recommendations`                            | Authenticated         | Ask the Gemini grocery assistant or request product recommendations |
| `/api/seller-applications/*`                                                  | Authenticated / admin | Apply to manage a store and review applications                     |
| `/api/admin/*`                                                                | Admin                 | Manage accounts, stores, products, orders, and transactions         |

## Roles and access

| Role     | Capabilities                                                                                 |
| -------- | -------------------------------------------------------------------------------------------- |
| `user`   | Shop, manage a cart, place orders, and manage customer account features                      |
| `seller` | Manage products and orders only after approval and assignment to a store                     |
| `admin`  | Review manager applications and administer stores, users, products, orders, and transactions |

Only customers can place grocery orders. Manager product operations, order queries, and dashboard analytics are scoped to the manager's currently assigned store.

## Payments and order lifecycle

- Stripe Checkout sessions are created by the API and verified server-side when the customer returns to the success page.
- Stripe BDT presentment depends on the connected account's country and currency eligibility. Bangladesh is not currently listed among Stripe's supported account countries; confirm eligibility with Stripe before relying on online payments.
- Cash-on-delivery orders receive a transaction record; the payment is marked paid when delivery is confirmed.
- The API has no Stripe webhook. Configure the frontend origin in `FRONTEND_URL` for success and cancellation redirects.
- Cancelling an eligible unpaid Stripe checkout expires its session and releases reserved product stock.

## Deployment

The `vercel.json` serverless entry point is `api.js`. Configure the same required environment variables in the deployment platform. The local `src/server.js` entry point is used by `npm run dev` and `npm start`.

Before deploying, configure the production MongoDB database, a unique `JWT_SECRET`, the exact frontend origin in `FRONTEND_URL`, and the provider keys needed by enabled features. Put `STRIPE_SECRET_KEY` in the API environment. Set `GEMINI_API_KEY` here only if using this API's `/api/ai/*` routes; the Next.js website assistant reads its Gemini key from the web deployment environment. Stripe Checkout uses redirects and server-side verification; this project does not configure Stripe webhooks.

## Troubleshooting

- **Database connection fails:** verify `MONGODB_URI` and `MONGODB_DB_NAME`.
- **Browser cannot reach the API:** start the server and set the frontend API URL to `http://localhost:8000`; configure `FRONTEND_URL` for deployed origins.
- **Stripe Checkout is unavailable:** configure `STRIPE_SECRET_KEY`.
- **Express AI routes return a configuration error:** set `GEMINI_API_KEY` in the API environment and restart or redeploy the API. For the website assistant, configure the key in the Next.js web environment instead.
- **Photo upload is unavailable:** set `IMGBB_API_KEY`, or use an HTTP(S) image URL.
- **Password reset email is unavailable:** configure SMTP settings; email delivery is required to send reset links.
