# Android rc4: release signing and S24 acceptance

Prepared Dec 15, 2026 (PT) on branch `5.0/android-rc4` (draft PR #79). This document authorizes
nothing: merging, running the release workflow, downloading or moving the APK, and installing
on the phone each need the owner's approval.

## 1. How rc3 was release-signed (verified from the repo and GitHub Actions records)

- **Workflow:** `.github/workflows/android-release-apk.yml`, "Android release APK". It runs on
  `push` to `main` and on `workflow_dispatch`, and only when the ref is `refs/heads/main` in
  `clayton-web/rocket-communicator`. Pull requests never sign.
- **rc3 run:** run `49373765064`, triggered by the push to `main` from the PR #76 merge
  (`078cb5e`), Dec 14, 2026, 11:32 AM PT. Every signing step succeeded, including "Decode the
  release keystore", "Build the signed release APK" and "Record APK and certificate SHA-256".
- **Signing material:** the four GitHub Actions secrets `ROCKET_ANDROID_KEYSTORE_B64`,
  `ROCKET_ANDROID_KEYSTORE_PASSWORD`, `ROCKET_ANDROID_KEY_ALIAS` and
  `ROCKET_ANDROID_KEY_PASSWORD`. The workflow decodes the keystore into a temp file, runs
  `./gradlew assembleRelease --no-daemon`, then deletes the keystore.
- **Build config:** the Actions variables `AICAA_SUPABASE_PUBLISHABLE_KEY`,
  `AICAA_SUPABASE_URL`, `AICAA_API_BASE_URL` and `AICAA_OWNER_WORKSPACE_DOMAIN` were all
  present, so the APK can sign in and points at the production API.
- **Recorded fingerprints** (artifact `android-release-apk`, `fingerprints.txt`):
  - `built-commit: 078cb5edf3985185d83efdad8cad0aa459710b66`
  - `apk-sha256: 93878fd6cdc11822101f8e3afa0b0ab7e59fdf6b3d6dcd56ee0149efb66c1861`
  - `cert-sha256: 5603fc66e789b1b318395d2d477ad97d0824c3725f9f6206b09a04537b9c6d9b`
- **Checked locally** with `aapt dump badging` and `apksigner verify --print-certs` on that
  artifact: package `com.aicommunication.assistant`, versionCode 9, versionName
  `0.9.5-rc3`, minSdk 31, signer `CN=Rocket Communicator release, O=Owner, C=CA`, certificate
  SHA-256 as above. This matches the roadmap record "signing certificate 56:03:FC…".
- **Later main build:** run `49681826227` (PR #77 merge `763a329`, Dec 15, 4:16 PM PT) also
  produced `0.9.5-rc3` (versionCode 9) with the same certificate
  (`apk-sha256 69fc58a0…4dc5`). Either rc3 build is the same app and signing identity.
- The rc3 artifact is kept until Dec 21, 2026. The repo is public, so the Actions artifact is
  not the owner-only delivery channel; the README says to copy it to the owner-only Drive record.

## 2. Producing a release-signed rc4 that upgrades rc3 in place

rc4 is `0.9.5-rc4`, versionCode **10**, the same application id. An in-place upgrade needs the
same signing certificate (`5603fc66…6d9b`) and a higher versionCode, and both hold only for a
build signed by the release workflow above.

**Constraint:** the workflow refuses any ref other than `main`. So a release-signed rc4 can
only be built **after PR #79 is merged to main**, which needs separate owner authorization.
Two ways to get it:

1. **Automatic:** merging PR #79 to `main` triggers the workflow on that push.
2. **Manual:** after the merge, run the workflow on `main`:
   `gh workflow run android-release-apk.yml --ref main` (or Actions → "Android release APK" →
   Run workflow → branch `main`).

If a merge is not wanted yet, the alternative is a small, separately reviewed change that lets
the workflow sign a named release branch or tag. That changes CI trust rules, so it needs the
owner's and Director's decision. It is not proposed here.

**Before running (owner or operator):**

1. Confirm the merged commit on `main` contains PR #79 and that CI is green on it.
2. Confirm `apps/android/app/build.gradle.kts` says `versionCode = 10` and
   `versionName = "0.9.5-rc4"`, and that `aicaa.conversationAttachments` is still default
   `false`.
3. Confirm production activation is complete, because rc4 sends `kind: "ask"` turns and reads
   `/api/v1/core/conversation`, which exist in production only after PR #77 is activated.

**After the run:**

4. Open the run summary and check `built-commit` is the intended `main` commit.
5. Download artifact `android-release-apk` (`rocket-release.apk`, `fingerprints.txt`) and move
   it to the owner-only Drive delivery record.
6. Verify: `sha256sum rocket-release.apk` equals `apk-sha256`;
   `apksigner verify --print-certs rocket-release.apk` shows exactly one signer with
   `5603fc66e789b1b318395d2d477ad97d0824c3725f9f6206b09a04537b9c6d9b`;
   `aapt dump badging rocket-release.apk` shows `versionCode='10'` and
   `versionName='0.9.5-rc4'`. **Stop if the certificate differs.**
7. Install over rc3 without uninstalling. Uninstalling would delete the app's Android Keystore
   owner key, and it would have to be enrolled again.

The debug APK built for review (`/workspace/rocket-5.0/rc4/rocket-0.9.5-rc4-debug-local.apk`)
is debug-signed and cannot upgrade rc3. No keystore or credential was read or used for this work.

## 3. S24 acceptance checklist (owner, after installing rc4)

Use ordinary, non-sensitive test messages.

1. **Upgrade:** rc4 installs over rc3 without uninstalling. You stay signed in, and a signed
   approval still works with your screen-lock passcode (the owner key was kept).
2. **Start:** after opening, the app goes straight to the conversation, not the menu.
3. **Theme:** switch the phone between light and dark mode. The app follows, and text stays
   readable in both.
4. **Send and follow up:** send a question. "Sending…", then "Got it. Starting…" or
   "Working on it…", then the answer appears in the thread. Send a follow-up; it is answered in
   context.
5. **Cancel:** send a longer request and tap Cancel while it runs. It shows Cancelled. Cancel a
   request that has just finished; it says it had already finished.
6. **Correction:** tap Edit on your latest message, change it and send. The corrected message is
   answered as a follow-up.
7. **History:** close the app fully and reopen it. The conversation is still there. Scroll up
   and tap "Earlier messages" if it appears.
8. **Process death:** type a draft without sending, then swipe the app away from Recents and
   reopen it. The draft is still in the composer.
9. **Network change:** turn on airplane mode and send. The message shows "Not sent" with Retry.
   Turn airplane mode off; the offline banner clears, and nothing is resent by itself. Tap Retry;
   it sends once.
10. **Activity:** open Activity from the top bar. Recent requests are listed; opening one shows
    its thread. "Tasks, Gmail, Messages and account" opens the earlier menu, and Back returns.
11. **Tables and long answers:** ask for an answer with a wide table. It scrolls sideways with a
    hint. A very long answer shows Show more / Show less.
12. **Font size 200%:** set Settings → Display → Font size to maximum. The composer, Send, top
    bar and answers stay usable, with no clipped buttons.
13. **TalkBack (optional):** turn on TalkBack. The composer reads "Message Rocket", Send reads
    "Send", your messages read "You said: …", and progress changes are announced.
14. **Keyboard:** the composer stays above the keyboard, and the latest message stays visible.
15. **Attachments stay off:** there is no attach button in the composer.

Report anything that fails with a screenshot and the step number.
