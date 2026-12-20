# 📱 CediSmart Mobile

**Production-grade React Native budget management app for iOS and Android.**

A modern, offline-capable mobile app for the CediSmart fintech platform. Built with Expo SDK 58, TypeScript, and NativeWind for a fast, responsive experience on limited bandwidth networks.

📖 **Complete User Guide:** See [HOW_TO_USE_CEDISMART.md](../HOW_TO_USE_CEDISMART.md) for an end-to-end user manual covering setup, MoMo auto-sync, budgeting, AI support, and offline workflows.

---

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Setup](#environment-setup)
- [Running Locally](#running-locally)
- [Navigation Structure](#navigation-structure)
- [State Management](#state-management)
- [Offline Support](#offline-support)
- [Building for Stores](#building-for-stores)
- [Development Workflow](#development-workflow)
- [Contributing](#contributing)

---

## Features

✅ **Live ChatGPT Voice Mode** — Full-screen liquid glass voice orb with dynamic physics, fluid resizing (large ↔ mini orb), and live speech-synced typography  
✅ **Natural Neural Voice (Gemini TTS)** — Warm, authentic spoken responses using Google's prebuilt `Kore` neural voice  
✅ **Hands-Free Conversational Turn-Taking** — Real-time Voice Activity Detection (VAD) with snappy 500ms pause turnaround, barge-in interruption, and 00:00 timestamp filtering  
✅ **Spoken & Autonomous Financial Actions** — Hands-free expense logging (e.g., *"Spent 50 on fuel with MoMo"*), live multi-wallet balance checks, and monthly budget status inquiries  
✅ **Live Budget & Reports X-Ray Telemetry** — Direct live access to active monthly budgets (spent, remaining, % used) and monthly cash flow reports (income, expenses, net savings, top categories)  
✅ **Tri-Lingual Intelligence** — Real-time switching between Standard Ghanaian English, authentic Ghanaian Pidgin, and Twi / Akan  
✅ **AI Command Center (`+` Sheet)** — Quick controls for Media (Camera, Photos, Files), Language pills, Auto-Pilot Toggle, Deep Financial Audit, and Auto-Speak Voice  
✅ **Advisor Mode vs. Auto-Pilot Mode** — Interactive in-chat confirmation cards (`[ Confirm & Save to Ledger ]` and `[ Edit in Form ]`) or autonomous execution with a 10s undo banner  
✅ **Receipt & Invoice Multimodal Scanner** — Visual OCR extraction for supermarket and store receipts with itemized breakdown and 1-tap ledger saving  
✅ **Reassuring Verbal Bridges** — Immediate active verbal bridges (*"Checking your balance real quick…"*, *"Logging that for you right away…"*) rotated dynamically across turns  
✅ **Unified Voice & Chat Thread** — Voice turns automatically append to the shared persistent conversation thread with in-voice typing and OpenAI-style attachment popup (Camera, Photos, Files)  
✅ **Phone-first authentication** — OTP via SMS & secure PIN entry  
✅ **Offline transactions** — Queue and sync when connectivity returns  
✅ **Multiple account types** — Bank, Mobile Money (MTN MoMo, Telecel Cash, AirtelTigo Money), Cash  
✅ **Budget tracking** — Real-time progress against monthly targets  
✅ **Transaction history** — Fast, searchable transaction log  
✅ **Spending analytics** — Monthly trends, category breakdown  
✅ **Biometric login** — Face ID / fingerprint (iOS/Android)  
✅ **Secure PIN storage** — Encrypted via device native storage  
✅ **Dark mode** — Native system theme & radio-style toggling  
✅ **Push notifications** — Budget alerts and transaction confirmations  
✅ **Offline Help Guides & Self-Heal** — Built-in offline knowledge base cards and plain-language diagnostic checks  

---

## Tech Stack

| Layer | Technology | Why |
|---|---|---|
| **Framework** | Expo (SDK 58) | Managed workflow — no native code needed for MVP |
| **Language** | TypeScript (strict) | Type safety across the entire app |
| **React** | React 19.2.3 | Latest hooks, concurrent rendering |
| **Navigation** | React Navigation v6 | Industry-standard, production-proven |
| **HTTP Client** | Axios | JWT interceptors, request/response middleware |
| **Server State** | TanStack Query v5 | Automatic caching, background refetch, offline support |
| **Global State** | Zustand | Lightweight, no boilerplate, type-safe |
| **Forms** | React Hook Form + Zod | Performant, DRY validation, type-inferred schemas |
| **Styling** | NativeWind v2 | Tailwind for React Native — responsive, utility-first |
| **Secure Storage** | Expo SecureStore | Platform-native encryption (Keychain/Keystore) |
| **Notifications** | Expo Notifications | Push alerts from backend |
| **Authentication** | Expo LocalAuthentication | Biometric (Face/Fingerprint) |
| **Offline Queue** | MMKV | Fast, persistent key-value store for sync queue |
| **Charts** | react-native-gifted-charts | Lightweight transaction and budget visualizations |
| **Icons** | lucide-react-native | Consistent, customizable icon library |

---

## Liquid Glass interface

The tab bar, quick actions, floating buttons, and sheet backgrounds use native Liquid Glass on supported iOS 26+ devices through `expo-glass-effect`. Android, web, older iOS versions, and clients without the native API use an opaque emerald-toned material with a subtle gradient. Financial cards and transaction rows retain solid backgrounds for readability.

Shared components live in `src/components/glass/`. Press feedback and the tab highlight use Reanimated springs; native stack transitions follow the platform. The accessibility provider responds to Reduce Motion and Reduce Transparency, including changes made while the app is open. Navigation clears the home indicator, hides when the keyboard opens, and reserves space for scrollable content.

Use SDK 57 Expo Go to try the native effect, or rebuild an existing development/preview client after installing this native module. A web preview shows the fallback, not iOS refraction.

When checking on a device, test all four tabs, add-transaction and budget actions, account/category sheets, light/dark themes, keyboard dismissal, and the two accessibility settings. Confirm that the final list items and Settings actions remain reachable above the floating bar.

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│          React Navigation Stack                  │
│  ┌────────────┐ ┌──────────┐ ┌──────────────┐   │
│  │   Auth     │ │   App    │ │   Modal      │   │
│  │ Navigator  │ │ Navigator│ │ Navigator    │   │
│  └────────────┘ └──────────┘ └──────────────┘   │
└──────────────────┬──────────────────────────────┘
                   │
         ┌─────────┼─────────┐
         │         │         │
    ┌────▼──┐ ┌────▼──┐ ┌───▼────┐
    │ Zustand│ │ Axios │ │  Query │
    │ Stores │ │Client │ │ Client │
    └────┬──┘ └───┬───┘ └───┬────┘
         │        │         │
    ┌────▼────────▼─────────▼─────┐
    │   Secure Storage (Keychain)  │
    │   MMKV (Offline Queue)       │
    │   Device Cache               │
    └──────────────────────────────┘
         │
    ┌────▼──────────────┐
    │  CediSmart API    │
    │  (FastAPI)        │
    └───────────────────┘
```

---

## Project Structure

```
cedismart-mobile/
├── src/
│   ├── api/
│   │   ├── client.ts                 # Axios instance + JWT interceptor
│   │   ├── mock/                     # Mock endpoints for offline dev
│   │   └── real/                     # Real API endpoints
│   ├── components/
│   │   ├── shared/                   # Reusable UI components
│   │   │   ├── Header.tsx
│   │   │   ├── Button.tsx
│   │   │   ├── Card.tsx
│   │   │   └── ...
│   │   └── ui/                       # Screens-specific UI parts
│   ├── hooks/
│   │   ├── useAuth.ts               # Authentication logic
│   │   ├── useOfflineSync.ts        # Offline queue sync
│   │   └── ...
│   ├── navigation/
│   │   ├── AppNavigator.tsx         # Main app stack
│   │   ├── AuthNavigator.tsx        # Auth flow stack
│   │   └── RootNavigator.tsx        # Root with linking
│   ├── screens/
│   │   ├── auth/
│   │   │   ├── RegisterScreen.tsx
│   │   │   ├── LoginScreen.tsx
│   │   │   └── SetPinScreen.tsx
│   │   ├── dashboard/
│   │   ├── transactions/
│   │   ├── budgets/
│   │   ├── reports/
│   │   └── settings/
│   ├── stores/
│   │   ├── authStore.ts            # Auth + user info
│   │   ├── offlineStore.ts         # Offline queue + connectivity
│   │   └── themeStore.ts           # Dark mode preference
│   ├── types/
│   │   └── index.ts                # Global TypeScript interfaces
│   └── utils/
│       ├── currency.ts             # GHS formatting
│       ├── notifications.ts        # Toast/alert helpers
│       ├── secureStorage.ts        # Keychain wrapper
│       └── dateFormat.ts           # Date parsing + formatting
├── assets/                          # Icons, fonts, splash images
├── app.json                         # Expo app config
├── app.tsx                          # Root component
├── tailwind.config.js               # NativeWind config
├── tsconfig.json                    # TypeScript config (strict)
├── package.json
└── README.md
```

---

## Getting Started

### Prerequisites

- **Node.js 22.13+** (Node.js 24 LTS recommended) and **npm** (or **yarn**)
- **Expo CLI:** use the project-local CLI with `npx expo`
- **Xcode 26.4+** (for iOS simulator, macOS only)
- **Android Studio** (for Android emulator or device)
- **CediSmart API** running locally or accessible via URL

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/cliff-de-tech/CediSmart.git
cd CediSmart/cedismart-mobile
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env:
# - EXPO_PUBLIC_API_BASE_URL=http://localhost:8000 (or production URL)
# - SENTRY_DSN=https://... (optional, for error tracking)
```

### 3. Start Expo Dev Server

```bash
npm start -- --clear
# or: npx expo start --clear
```

Use Expo Go for SDK 58 when opening this project on a physical device. After upgrading, stop any existing Metro server and restart it with the command above to clear cached bundles.

Custom native features such as dynamic app icons and the Android SMS receiver require a development or preview build. Rebuild existing native apps after this SDK upgrade.

**Known Expo Doctor warning:** `@howincodes/expo-dynamic-app-icon@3.0.2` requires `expo-modules-core` as a peer dependency. The project declares the SDK 57-compatible version to satisfy it. Expo Doctor nevertheless warns that this package should not be installed directly; removing it produces a missing-peer warning instead. The installed version is shared with Expo, and the other 20 Doctor checks pass.

The Expo CLI will display options:

```
› Press i │ open iOS Simulator
› Press a │ open Android Emulator
› Press w │ open web (limited support)
› Press r │ reload app
› Press m │ toggle menu
```

---

## Environment Setup

### `.env` Template

```bash
# API
EXPO_PUBLIC_API_BASE_URL=http://localhost:8000

# Auth (if using OAuth)
# OAUTH_CLIENT_ID=...
# OAUTH_REDIRECT_URL=...

# Error Tracking (optional)
SENTRY_DSN=

# Feature Flags
EXPO_PUBLIC_ENABLE_MOCK_API=false  # Use mock data for offline dev
EXPO_PUBLIC_DEBUG_MODE=false        # Log API requests/responses
```

### Required Permissions

The app requests these permissions:

| Permission | Why |
|---|---|
| `CAMERA` | Transaction receipt capture (future) |
| `PHOTO_LIBRARY` | Profile picture upload |
| `CONTACTS` | Money transfer recipient autocomplete (future) |
| `BIOMETRIC` | Face ID / fingerprint login |
| `NOTIFICATIONS` | Budget alerts and transaction confirmations |

All permissions are requested **at runtime**, not in the manifest — giving users full control.

---

## Running Locally

### Option 1: iOS Simulator (macOS only)

```bash
npm start
# Press i
```

### Option 2: Android Emulator

```bash
# First, start Android Studio and launch a virtual device
npm start
# Press a
```

### Option 3: Physical Device

1. Install the **Expo Go** app from App Store / Play Store
2. Run `npm start`
3. Scan the QR code displayed in your terminal
4. App loads in Expo Go (great for quick testing, slower than native build)

### Option 4: Web (Limited Support)

```bash
npm start
# Press w
```

> ⚠️ Web support is **read-only** for development. Use a simulator for full feature testing.

---

## Navigation Structure

```
RootNavigator
├── AuthNavigator (when not logged in)
│   ├── WelcomeScreen (welcome & gate check)
│   ├── RegisterScreen (registration initiation)
│   ├── OTPVerifyScreen (verification code check)
│   ├── SetPINScreen (initial PIN creation)
│   └── LoginScreen (phone + PIN authentication)
│
└── AppNavigator (when logged in)
    ├── DashboardScreen (main dashboard hero card + activity)
    ├── AddTransactionScreen (manually enter transaction details)
    ├── BudgetsScreen (manage monthly spending goals)
    ├── ReportsScreen (spending trends and breakdown)
    ├── AccountsScreen (link MoMo portals and bank accounts)
    └── SettingsScreen (profile, change PIN, Ghana Card KYC)
```

Each navigator manages its own state via React Navigation's linking configuration.

---

## State Management

### Zustand Stores

**`authStore`** — Authentication state
- `user` — Current user profile
- `tokens` — Access + refresh JWT
- `login()` — Handle OTP verification
- `logout()` — Clear tokens and user
- `refreshToken()` — Silent refresh on app resume

**`offlineStore`** — Offline capability
- `isOnline` — Network connectivity status
- `syncQueue` — Pending transactions to sync
- `addToQueue()` — Enqueue transaction
- `sync()` — Flush queue when online

**`themeStore`** — UI preferences
- `isDarkMode` — Theme preference
- `toggleTheme()` — Switch theme

### TanStack Query

```typescript
// Example: Fetch transactions with automatic caching
const { data, isLoading, error } = useQuery({
  queryKey: ['transactions', month],
  queryFn: () => api.getTransactions(month),
  staleTime: 5 * 60 * 1000,  // 5 minutes
});
```

Query automatically:
- ✅ Caches responses
- ✅ De-duplicates requests
- ✅ Refetches in background
- ✅ Handles offline gracefully (returns cached data)

---

## Offline Support

### How It Works

1. **User goes offline** → App detects via `NetInfo`
2. **User tries to create transaction** → Stored in MMKV queue + local state
3. **UI shows "pending sync" badge**
4. **Connection returns** → `useOfflineSync` hook triggers
5. **Queue flushed to API** → Transactions synced server-side
6. **Local state merged** → Transaction marked "synced"

### Offline Queue Example

```typescript
// screens/transactions/AddTransactionScreen.tsx
const handleSubmit = async (data) => {
  const tx = await createTransaction(data);
  
  if (!isOnline) {
    offlineStore.addToQueue(tx);  // Queue locally
    return;
  }
  
  // Normal sync to API
  await api.createTransaction(tx);
};
```

### Testing Offline Mode

```bash
# In Expo dev menu:
1. Press m (menu)
2. Toggle "Disable Fast Refresh"
3. Restart app with airplane mode ON
4. Test creating transactions (should queue)
5. Disable airplane mode
6. Transactions auto-sync
```

---

## Building for Stores

### iOS (TestFlight → App Store)

```bash
eas build --platform ios
# Follow the prompts to sign certificates

# Upload to TestFlight
eas submit --platform ios
```

### Android (Google Play)

```bash
eas build --platform android --local
# Creates .aab for Play Store

eas submit --platform android
```

See [Expo EAS docs](https://docs.expo.dev/eas/build/) for full CI/CD setup.

---

## Development Workflow

### Scripts

```bash
# Start dev server
npm start

# Type check
npm run type-check

# Lint
npm run lint

# Format
npm run format

# Test (if Jest/Vitest added)
npm test
```

### Environment-Specific Builds

```bash
# Development build with debug symbols
eas build --platform ios --profile preview

# Production build for App Store
eas build --platform ios --profile production
```

### Debugging

- **React DevTools:** `npm run react-devtools` (if installed)
- **Debugger:** Open Chrome DevTools via Expo CLI menu
- **Network logs:** Enable `EXPO_PUBLIC_DEBUG_MODE=true` in `.env`

---

## 🧪 Testing & Verification
All client-side verification SMS checks are offloaded to Clerk.
To bypass SMS check for local tests or Store review submissions, configure **Test Phone Numbers** in the Clerk Dashboard. These numbers will work immediately with the code you assign them (e.g. `123456`) without sending a real SMS.

## 🚀 Future Mobile Updates

Key client-side updates planned for subsequent releases:
- 📲 **Native SMS Parser**: Android background receiver implementation using permissions `RECEIVE_SMS` and `READ_SMS` to auto-capture MoMo logs.
- 🔌 **Bank API Sync**: Visual linkages and oauth setup for banks and MoMo wallets via Paystack or Mono.
- ⏰ **Bill Calendars**: Dashboard list and alerts/reminders for recurring expenses.
- 👥 **Group Ledgers**: Visual SUSU group creation, member ledger logs, and contribution tracking.
- 🔒 **SSL Pinning**: Certificate pinning in the Axios wrapper configuration to prevent MitM snooping.

---

## Contributing

1. **Branch naming:** `feature/`, `bugfix/`, `chore/` prefixes
2. **Commit messages:** Conventional Commits (feat:, fix:, docs:, etc.)
3. **Code style:** `npm run format` before pushing
4. **Type safety:** No `any` — `@typescript-eslint/no-explicit-any` enforced
5. **Testing:** Add tests for new hooks and utilities

```bash
# Before submitting PR
npm run format
npm run lint
npm run type-check
```

---

## License

Proprietary — © 2026 CediSmart. All rights reserved.

### Android wallet sync and updates

In **Accounts → Configure SMS Auto-Sync**, link one mobile money account per network, allow incoming SMS and optionally allow notifications. An active trial or Pro subscription is required. The receiver processes new confirmations only. It joins multipart SMS, filters by sender and content on the phone, then queues matching messages for the authenticated API over HTTPS. It does not scan the inbox. The sync credential expires with the sign-in session and is limited to the SMS webhook.

The server recognizes MobileMoney and MTN-MoMo, T-CASH and Telecel/Vodafone Cash, and AT Money and AirtelTigo Money variants. AT sender names still need confirmation on a real SIM. A transaction ID and a supported transaction format are required. Unknown senders, promotions, loan notices and one-time codes are excluded. Sender IDs can be spoofed. Compare entries against your wallet statement. If multiple wallets use the same provider, Android will report an ambiguous match instead of picking one. The latest result appears in the Android tab under SMS Auto-Sync.

#### Release from a phone

1. Deploy the API revision with `/auth/sms-token` and `/transactions/sms-webhook`. Check that the existing EAS project has the original Android signing key. Save an Expo access token as the GitHub Actions repository secret `EXPO_TOKEN`.
2. On GitHub, go to **Actions → CediSmart Android release → Run workflow** on **main**. Select **preview-apk**. It builds and publishes the signed APK to the public **android-preview** prerelease. Each build needs a higher `expo.android.versionCode` and each native runtime change needs a new `expo.version`.
3. For phones on the original preview 2.0.0, run **preview-2.0.0-bridge** once after the APK is available. Check for updates and restart. Check again to download the APK in the browser and open it. If the original build lacks the preview channel, open the APK from the GitHub prerelease directly. Keep the existing app installed. A signing mismatch requires a correctly signed build.
4. Use **preview-ota** or **production-ota** for later compatible JavaScript and asset updates. These target the matching EAS channel and runtime. Expo downloads compatible updates on launch for the next startup. The Settings button can apply them immediately. Native production builds use Google Play.

On preview 2.1.0 and later, automatic checks offer new APKs at most once per build. Manual checks are always available. If Android asks, allow installation from CediSmart and retry. The app verifies the release digest, package, version and signing certificate before opening the Android installer. Android requires confirmation.

For a device smoke test, verify a new payment and a receipt on separate providers, repeat after 15 minutes with the app closed, then check that each account and net worth refresh on resume. Confirm a promotional SMS creates no entry. Test a same-key higher-version APK on a spare device before distributing to users.
