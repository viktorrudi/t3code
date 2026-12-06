# T3 Code Mobile

> [!NOTE]
> To install the released app from the App Store or Google Play, see [Mobile app](../../docs/user/install.md#mobile-app). This guide covers building it from source.

## Quickstart

> [!NOTE]
> Uses native modules so using Expo Go is not supported. You need to use the Expo Dev Client.

This app has three variants:

- `development`: Expo dev client, installable side-by-side as `T3 Code Dev`
- `preview`: persistent internal preview build, installable side-by-side as `T3 Code Preview`
- `production`: store/release build as `T3 Code`

Run commands from `apps/mobile`.

T3 Connect is optional and disabled in a fresh clone. Public configuration belongs in the
repository-root `.env` or `.env.local`, not an `apps/mobile/.env` file. See
[`../../.env.example`](../../.env.example).

## Development

For simulator, emulator, or Android phone development, boot or connect a device, then install the
native client that matches this checkout before starting Metro:

```bash
vp run mobile:install ios [simulator-udid]
# Or: vp run mobile:install android [emulator-or-phone-serial]
vp run dev:client
```

The device argument can be omitted when exactly one device is booted or connected. The helper
compares this checkout's Expo fingerprint and the installed binary with its last install record,
and reuses a matching client. Otherwise it installs the build for that fingerprint from
`~/.cache/t3code/native-clients/artifacts`, then the shared task cache, and builds only when
neither has it. A build runs in the `Mobile Dev Client` workflow (Blacksmith runners with warm
Gradle and ccache state, and a macOS runner for iOS) when `gh` may dispatch workflows on
`pingdotgg/t3code` and HEAD is pushed; the helper waits for the client in the shared cache.
Otherwise, or when HEAD lacks your native edits or `T3_NATIVE_CLIENT_BUILD=local` is set, it builds
on this machine. Main's client is built there on every native change, so most checkouts hit. One iOS simulator build serves every iPhone and iPad simulator, and one APK per
ABI (x86_64 or arm64-v8a) serves every emulator and phone of that ABI. Build output goes to the
log file it prints (`T3_NATIVE_CLIENT_VERBOSE=1` streams it instead). Builds are shared back when
your task-cache login (`bash infra/task-cache/install.sh`) can write. `T3_NATIVE_CLIENT_CACHE=read`
skips the upload and `off` skips the shared cache. Physical iPhones still use `vp run ios:dev`.

`--session <name>` installs into an agent-device session opened elsewhere, such as a device pool
or a cloud simulator, instead of a local device: `vp run mobile:install android --session pool-1
--metro http://<this-machine>:8081`. It uses only the cached build (x86_64 by default; `--abi`
for ARM) and fails with the next step when no machine has built this fingerprint yet.

For a read-only decision, run `node ../../scripts/mobile-native-client.ts check <ios|android>
[device]`: exit 0 means compatible, 2 means an install is needed, and 1 means an operational error.
An externally installed client is unverified until the helper installs it once.

Start Metro for an already verified dev client:

```bash
vp run dev:client
```

Metro keeps its transform cache between ordinary starts. If the cache itself is causing stale or
invalid output, clear it for one development-client start:

```bash
vp run dev:client:reset
```

Run that reset once after installing or changing the Uniwind dependency patch. Cached transforms
can otherwise reference its previous pnpm package path. Ordinary Metro starts still keep the cache.

Component edits use Fast Refresh. See [mobile development lifecycle](../../docs/internals/mobile-development.md)
before changing runtime ownership or refresh behavior.

Build and run the local iOS dev client:

```bash
vp run ios:dev
```

After changing a native dependency patch, rerun CocoaPods before rebuilding an existing iOS
project. pnpm gives each patch hash a new package path; Pods can otherwise keep compiling the
previous directory.

If your Xcode account only has a Personal Team, use a bundle identifier you control and opt into the
reduced-capability local build. Personal Team builds omit the widget and share extensions, push
entitlement, and native Sign in with Apple entitlement; builds without this opt-in are unchanged.

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.t3code.dev \
vp run ios:dev
```

Build and install a self-contained Release app that does not need Metro:

```bash
vp run ios:release
```

The Personal Team equivalent also needs a unique bundle identifier:

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.t3code \
vp run ios:release
```

Build and run the local iOS preview app:

```bash
vp run ios:preview
```

### Personal iOS fork

Sign in to Xcode with the Apple Developer account you want to use. Pair your iPhone
with the Mac and enable Developer Mode. Run the release install from `apps/mobile`:

```bash
T3CODE_IOS_FORK_TEAM_ID=YOURTEAMID vp run ios:fork:release
```

Select your phone when prompted. This installs **T3 Code Personal** alongside
the App Store app. It embeds the app bundle, so the phone can open it without
Metro. The default bundle ID is `com.viktorrudi.t3code`. If you need a different
ID, set `T3CODE_IOS_FORK_BUNDLE_ID` when building. Use the same ID for app
updates so iOS preserves the fork's data. Xcode signs the app and its widget and
share extensions with your team. The team needs access to their shared App Group.

Open the fork's **Settings → Environments → Add environment** to scan a
pairing QR from your T3 server. Each app maintains its own saved environments.
The fork uses direct server connections. Its local installs have Expo updates
and T3 Connect turned off.

Personal notifications use the standalone hub in `scripts/push-hub`. The hub
runs on the always-on Agents Mac and connects to each environment with its own
read-only pairing session. The production APNs key stays on that Mac. Phone
alerts require the TestFlight build; the direct-device build uses development
signing and does not register with the production hub.

The personal app's **Live Activity** setting is off by default. Connect notifications,
then enable it while the app is open. The hub combines paired environments into
one card with up to four rows: threads the thread list shows (no subagents, side
chats or tasks delegated from an open thread) that are working, need you, or
finished unread. A completed run stays until its shell's `lastVisitedAt` reaches
`latestRunCompletedAt`, so opening it from any client clears it. Changes go out
within about a second at high priority; unchanged cards renew their two-minute
stale date each minute. The hub ends the card after 15 seconds without rows and
starts a new one through the phone's push-to-start token when work appears, even
with the app closed. iOS then wakes the app in the background, and the patched
`expo-widgets` reports the new card's update token; without that token the hub
cannot update or end the card. A disconnected environment keeps its last rows for
two minutes.
**Chat alerts** can be turned off separately; the hub then sends that phone only
Live Activity updates.
Deploy the updated hub before shipping the phone toggle. Existing alert devices
and alert delivery keep their current behavior without activity registrations.

Build the hub with `cd apps/mobile/scripts/push-hub && vp pack`. Copy the resulting
`.t3/push-hub/main.mjs` to the hub's private directory outside the repository.
Use Node 24 or newer. Its `config.json` specifies `directory`, `publicOrigin`,
`port`, `apns` (`keyPath`, `keyId`, `teamId`, `bundleId`) and `environments`
(`environmentId`, `name`, `origin`, `credentialPath`). Keep the directory mode
700 and credentials mode 600. Serve its loopback port through a separate
Tailscale HTTPS port, preserving the existing T3 route.

For each environment, create a fresh `t3 pair --scope orchestration:read` token
and save it to a private temporary file. Run
`node main.mjs pair /absolute/config.json <environment-id> /absolute/token-file`,
then remove the temporary file. Use pairing-link tokens, since desktop and CLI
bootstrap credentials do not create renewable sessions. Revoking the session in
that environment's Connections settings stops hub access.

`install.sh <absolute-node-path> <absolute-hub-directory>` installs the user's
LaunchAgent. It starts at login and restarts after failures; keep that user logged
in and the Mac awake. To stop it, run
`launchctl bootout gui/$(id -u)/com.viktorrudi.t3-personal-push`.
`node main.mjs status /absolute/config.json` reads the last connection and delivery
health. A stale `checkedAt` means the service is not reporting.

Run `node main.mjs invite /absolute/config.json` to create a private, one-use
phone invitation that expires in 15 minutes. In the app, open Settings,
Notifications, Connect notifications and paste the invitation URL. Response
previews can be disabled there; titles still pass through Apple. Disconnect
notifications removes that phone from the hub. Delivery requires the hub and
the relevant environment online; recent completions during reconnect gaps are
recovered for up to one hour. Rebuild and redeploy the hub when upgrading the
environments so its bundled protocol matches them. APNs delivery still needs
a real locked-phone test.

#### Private updates through TestFlight

Use the same Apple team and bundle ID for every build. In App Store Connect,
create the iOS app record for that ID, then create an internal TestFlight group
with automatic distribution and add your Apple account. Register the matching
App Group for the app and both extensions, and the `.watchkitapp` App ID with
Push Notifications for the [embedded Apple Watch app](watch/README.md). Sign in to that team in Xcode.

From a worktree of the reviewed fork, run these commands from `apps/mobile`.
Replace the team ID and upstream tag with those used by the release.

```bash
export T3CODE_IOS_FORK_TEAM_ID=YOURTEAMID
vp run ios:fork:distribution plan v0.1.11
vp run ios:fork:distribution archive v0.1.11
vp run ios:fork:distribution upload "/path/printed/by/archive"
```

`plan` checks the resolved Expo identity and upstream ancestry. `archive` builds
and verifies a signed Release archive from the clean reviewed commit. It uses
CocoaPods and regenerates the ignored `ios/` directory in that checkout. `upload`
sends that archive to **TestFlight Internal Only** through Xcode. Xcode manages
the Apple build number. Keep the Apple marketing version at or above the existing
TestFlight version using `T3CODE_MOBILE_VERSION` when needed. The default release
directory is `~/Library/Application Support/T3 Code Personal/Releases`.

Keep each archive's source, stable upstream tag and commit, version, and
distribution log together. After Xcode reports success, confirm the actual build
number and availability to your internal group in App Store Connect. If upload
aborts, check the exact attempt in App Store Connect before retrying. For a
confirmed failed attempt, move that release's `upload/` log directory aside and
retry the same archive. Record verified group availability in `testflight.json`
beside `archive.json` with `availableAt`, `buildNumber` and, if Apple reports it,
`expiresAt`. Record phone confirmation separately. After the first install, enable Automatic Updates on the
app's TestFlight page. Apple expires TestFlight builds after 90 days.

For a change requested in the fork's T3 project, use the current personal iOS
release commit as the base, check affected flows and run focused tests. Have
Claude Opus 5.5 on Claude Personal review the final diff. Archive the reviewed
commit and continue through the authorized delivery path. Record the last
confirmed stage and any checks on the phone. For an upstream update, reconcile
the exact offered stable tag, keep local iOS changes, and verify compatibility
against the intended T3 backend before delivering. Include an in-place upgrade
check when local storage or pairing credentials change. A server migration follows
the Mac installation procedure and runs on the host.

Inspect the resolved Expo config for a variant:

```bash
vp run config:dev
vp run config:preview
```

Run static checks for mobile native code:

```bash
node ../../scripts/mobile-native-static-check.ts
```

The native lint task runs SwiftLint for Swift plus ktlint and detekt for Kotlin. Missing native tools are reported as warnings and skipped locally. CI installs the default toolset from `apps/mobile/Brewfile` before running the native checks.

## EAS Builds

Preview and production variants use Expo fingerprinting so OTA updates only reach binaries with matching native dependencies, config plugins, and patches. CI uses the `preview:dev` profile to reuse a compatible native build when possible.

The development variant uses `appVersion` to avoid recalculating the native fingerprint for each Metro launch manifest. `MOBILE_VERSION_POLICY` can override either default. If you distribute a custom Release build with the development identity and publish OTA updates to it, set `MOBILE_VERSION_POLICY=fingerprint` for both its build and updates. Changing the runtime policy requires a native rebuild for OTA matching; an existing dev client can still load local Metro bundles.

For preview or production EAS environments, set `T3CODE_CLERK_PUBLISHABLE_KEY`,
`T3CODE_CLERK_JWT_TEMPLATE`, and `T3CODE_RELAY_URL`
as EAS environment variables. Expo config maps the canonical values into the mobile build.

Create a PR preview dev-client build manually:

```bash
vp run eas:ios:preview:dev
```

Create a cloud dev-client build:

```bash
vp run eas:ios:dev
```

Create a persistent preview build:

```bash
vp run eas:ios:preview
```

Android equivalents:

```bash
vp run eas:android:dev
vp run eas:android:preview:dev
vp run eas:android:preview
```

Without push-to-start, work that begins while the app is backgrounded and no Live Activity is live appears at the next foreground.
