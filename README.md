# GreenBasket Server

Express API for the GreenBasket grocery marketplace. It handles authentication, store and product management, carts, orders, payments, dashboards, and the grocery assistant.

## Live API

No public API deployment URL is configured yet. For local development, the health endpoint is [http://localhost:8000/api/health](http://localhost:8000/api/health).

## Stack

- Node.js 20.19+
- Express 5 (ES modules)
- MongoDB native driver
- JWT authentication and bcrypt password hashing
- Stripe Checkout and cash on delivery
- Gemini grocery assistant and ImgBB image uploads

## Run locally

From the project root, use a terminal for the server:

```powershell
cd app
npm install
```

Create `app/.env` and configure the required values below. Do not copy credentials from an example or commit this file.

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB connection string |
| `MONGODB_DB_NAME` | Yes | Database name |
| `JWT_SECRET` | Yes | Secret used to sign API access tokens |
| `FRONTEND_URL` | Production | Frontend origin allowed by CORS; use `http://localhost:3000` locally |
| `PORT` | No | API port; defaults to `8000` |
| `JWT_EXPIRES_IN` | No | Token lifetime; defaults to `7d` |
| `STRIPE_SECRET_KEY` | Stripe payments | Stripe secret key for hosted Checkout |
| `GEMINI_API_KEY` | AI assistant | Gemini API key; required for AI responses |
| `IMGBB_API_KEY` | Image uploads | Enables profile and product photo uploads; image URLs work without it |
| `SMTP_HOST`, `SMTP_FROM` | Password reset email | SMTP server and sender address |
| `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | No | Optional SMTP connection settings |
| `GOOGLE_CLIENT_ID` | Google sign-in | OAuth client ID used to verify Google credentials |

Keep secrets in environment variables. Use test credentials for local payment testing and never put server secrets in frontend variables.

Start the API:

```powershell
npm run dev
```

The API listens on `http://localhost:8000` by default. On startup it connects to MongoDB and ensures default grocery categories exist.

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the API with Nodemon |
| `npm start` | Start the API with Node |
| `npm run seed` | Upsert development admin, buyer, and manager accounts |
| `npm test` | Run the MongoDB-memory-server smoke suite |

The seed command prints development credentials. Use these only locally; replace or remove the seeded accounts before deploying.
It creates users but does not create a store or products. Default categories are ensured when the API starts. An administrator must assign a store to the approved manager account before it can manage inventory.

## API areas

All API routes use the `/api` prefix.

| Area | Routes |
| --- | --- |
| Authentication | `/api/auth`, `/api/users` |
| Products and categories | `/api/products`, `/api/listings`, `/api/categories` |
| Stores and carts | `/api/stores`, `/api/cart` |
| Orders and payments | `/api/orders`, `/api/payments` |
| Applications and reviews | `/api/seller-applications`, `/api/reviews` |
| Dashboards and admin | `/api/dashboard`, `/api/admin` |
| Grocery assistant | `/api/ai/chat`, `/api/ai/recommendations` |
| Health | `/api/health` |

Protected endpoints accept a JWT as a Bearer token. Only customers (`user`) can place orders. Store managers (`seller`) must be approved and assigned a store; their product, order, and analytics access is limited to that assigned store.

## Payments and order lifecycle

- Stripe Checkout sessions are created by the API and verified server-side when the customer returns to the success page.
- Cash-on-delivery orders receive a transaction record; the payment is marked paid when delivery is confirmed.
- The API has no Stripe webhook. Configure the frontend origin in `FRONTEND_URL` for success and cancellation redirects.
- Cancelling an eligible unpaid Stripe checkout expires its session and releases reserved product stock.

## Deployment

The `vercel.json` serverless entry point is `api.js`. Configure the same required environment variables in the deployment platform. The local `src/server.js` entry point is used by `npm run dev` and `npm start`.

## Troubleshooting

- **Database connection fails:** verify `MONGODB_URI` and `MONGODB_DB_NAME`.
- **Browser cannot reach the API:** start the server and set the frontend API URL to `http://localhost:8000`; configure `FRONTEND_URL` for deployed origins.
- **Stripe Checkout is unavailable:** configure `STRIPE_SECRET_KEY`.
- **AI returns a configuration error:** set `GEMINI_API_KEY` on the server and restart it.
- **Photo upload is unavailable:** set `IMGBB_API_KEY`, or use an HTTP(S) image URL.
- **Password reset email is unavailable:** configure SMTP settings; email delivery is required to send reset links.
