# LedgerMind — Hindsight AP Agent

LedgerMind (Hindsight AP Agent) is an intelligent financial operations platform that extracts incoming invoices, validates them against historical vendor baselines and three-way procurement matches, detects anomalies using deterministic statistical rules, and **remembers verified human reviewer decisions** across future invoices using **Persistent Hindsight Memory** backed by **MongoDB Atlas** and **Firebase Authentication**.

---

## Architecture

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Three.js (`src/`)
- **Authentication**: Firebase Authentication (Google Sign-In with `emailVerified === true` enforcement client-side and via Firebase Admin ID token verification server-side)
- **Database**: **MongoDB Atlas** via official `mongodb` driver (`server/db/mongo.ts`, cached `MongoClient` on `globalThis`, per-user `userId` isolation, atomic transactions, and compound indexes)
- **AI Engine**: Server-side `@google/genai` SDK (`gemini-3.5-flash-lite` / configurable `GEMINI_MODEL`) for streaming finance chat and invoice document extraction (`multer.memoryStorage()` — zero disk writes)
- **Deployment**: Dual-runtime support for **Vercel Serverless Functions** (`api/index.ts` + `vercel.json`) and local Express + Vite dev (`server.ts`)

---

## Key Capabilities

1. **Persistent Hindsight Memory (Episodic, Semantic, Procedural)**
   - **Semantic Memory**: Verified vendor bank references, payment terms, median/IQR unit prices, and reviewer-approved exceptions (`LEARNED FROM REVIEWER`).
   - **Episodic Memory**: Historical invoice settlements, disputes, corrections, and human audit outcomes.
   - **Procedural Memory**: AP governance rules (mandatory bank-change payment holds, duplicate guards, three-way match thresholds).
   - **Live Before/After Toggle**: Toggle **Hindsight Memory ON / OFF** in the top bar to observe how verified reviewer decisions suppress approved exceptions while preserving critical holds.

2. **Deterministic Financial Anomaly & Risk Engine**
   - Exact & normalized near-duplicate invoice detection (`RULE-DUP-EXACT`, `RULE-DUP-NEAR`).
   - Bank-detail mismatch critical hold (`RULE-BANK-MISMATCH`).
   - Robust statistical unit-price & quantity outlier analysis (median, MAD, IQR, sample-size aware).
   - Arithmetic & GST tax calculation verification.
   - Three-Way Matching across Purchase Orders (PO), Goods Receipt Notes (GRN), and Vendor Invoices.

3. **Conversational AI Finance Assistant (`LedgerMind Assistant`)**
   - Real-time SSE streaming grounded in the signed-in user's MongoDB records (selected invoice, open anomaly flags, vendor profiles, Hindsight memories, and review history) with last-20-message conversation context, Markdown rendering, and explicit error/Retry handling.
   - Mobile-first `100dvh` + `visualViewport` layout with sticky safe-area bottom composer so soft keyboards on `360px`/`390px` screens never cover the input.

4. **Interactive 3D Vendor Intelligence Network**
   - Three.js WebGL network visualizing Vendors, Invoices, and Anomalies with orbit controls, node selection, suspicious relationship highlighting, and 2D table fallback.

---

## Environment Variables

### Server-Side Variables (Vercel Project Settings / `.env`)
- `MONGODB_URI` — MongoDB Atlas connection string (`mongodb+srv://...`)
- `MONGODB_DB` — Target database name (default: `ledgermind`)
- `GEMINI_API_KEY` — Google Gemini API key (server-side only, never exposed to client)
- `GEMINI_MODEL` — Optional override (default: `gemini-3.5-flash-lite`)
- `FIREBASE_PROJECT_ID` — Firebase project ID matching your client config
- `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`) — Recommended for full cryptographic verification on Vercel
- `CORS_ORIGINS` / `APP_URL` — Optional comma-separated allowed origins for cross-origin preview deployments

### Client-Side Variables (`VITE_*`)
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`

*(See `.env.example` for template values.)*

### Firebase Console Checklist
1. **Authentication → Sign-in method**: Enable **Google** provider.
2. **Authentication → Settings → Authorized domains**: Add `localhost`, your AI Studio preview domain, and your production `*.vercel.app` / custom domain.

---

## Running Locally & Testing

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. Sign in with a verified Google account; on first sign-in your isolated workspace in MongoDB Atlas is seeded automatically with 5 synthetic Indian enterprise vendors, 52 historical settled invoices, PO/GRN records, and 10 demo/test scenarios.

Run verification checks:
```bash
npm run lint
npm run build
npm test
```

Health endpoints:
- `GET /api/health` — Service & environment configuration status
- `GET /api/ai-health` — Live Gemini API connectivity check
- `GET /api/db-health` — Live MongoDB Atlas write/read/delete probe
