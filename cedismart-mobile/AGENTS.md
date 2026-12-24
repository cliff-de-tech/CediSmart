# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v58.0.0/ before writing any code.

# Git Workflow

After every completed development task, always commit the changes with a clear conventional commit message (e.g. `feat:`, `fix:`, `chore:`) and push to `origin main`.

- Run the relevant checks first (e.g. `npx tsc --noEmit` for mobile; `black`, `ruff`, `mypy --strict`, `pytest` for the API) and only commit if they pass.
- Never commit `cedismart-web/UI_UX_RECOMMENDATIONS.md` — it is a local guide for web UI polish only.

- Before every Android APK or compatible OTA release, update the in-app What’s New entries in `src/components/shared/ActivityCenter.tsx` to describe the actual shipped changes. Verify release notes with the release checks.

- Every new native APK must increment android.versionCode and bump the public semantic version in app.json, package.json and the root lockfile metadata. Use minor for feature releases, patch for fixes, major for breaking changes; keep the appVersion runtime policy and publish a signed APK for a new runtime. Compatible JS-only OTA updates retain the installed app version and refresh What’s New. Never reuse an APK build number.
