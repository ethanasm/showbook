import type { ExpoConfig } from 'expo/config';
import {
  withAndroidManifest,
  withAppDelegate,
  withGradleProperties,
  withInfoPlist,
  withProjectBuildGradle,
  type ConfigPlugin,
} from 'expo/config-plugins';

// Asset files in ./assets are the production brand assets — the gold
// ticket BrandMark. icon.png is 1024×1024 with the #0C0C0C background
// baked in; adaptive-icon.png is the same foreground on transparent so
// Android can composite it over the bg color below; splash.png is a
// 1080×1180 tightly-framed mark rendered as a centered logo (sized via
// the splash plugin's `imageWidth` below), not a full-bleed background;
// splash-icon-android.png is the ticket mark alone on transparency, padded
// for the Android 12+ circular splash-icon mask (see the splash plugin
// config below). The source SVG + render script live under
// `assets/logo-mocks/` so the masters stay revisable.
//
// Google Maps API key (used by react-native-maps on the Map tab):
//   EXPO_PUBLIC_GOOGLE_MAPS_API_KEY  — single key sourced from the user's
//                                      local env (.env.local / eas.json env /
//                                      EAS env var).
// The key is read at config-resolution time and threaded into the
// react-native-maps plugin props below (`androidGoogleMapsApiKey`), which is
// what writes the `com.google.android.geo.API_KEY` meta-data into
// AndroidManifest.xml at prebuild. Never inline a key in this file.
//
// Do NOT move the key back to `android.config.googleMaps.apiKey` /
// `ios.config.googleMapsApiKey`: Expo SDK 56 dropped the prebuild handling
// for those fields (`@expo/prebuild-config` no longer reads them — they're
// dead config), and the react-native-maps plugin listed *without* props
// actively REMOVES the API-key meta-data from the manifest. That combination
// shipped an Android binary with no key, and the Google Maps SDK hard-crashes
// the app the moment the Map tab's MapView initialises without one.
// lib/__tests__/maps-config.test.ts pins the plugin-props wiring.
//
// iOS intentionally gets no key: the Map tab uses Apple Maps
// (PROVIDER_DEFAULT), and passing `iosGoogleMapsApiKey` would pull the
// Google Maps iOS pod + AppDelegate init into the build for nothing.

const GOOGLE_MAPS_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '';

// Google OAuth on native uses the *application id* (iOS bundle id / Android
// package) as the redirect URI scheme. expo-auth-session's Google provider
// calls `makeRedirectUri({ native: `${Application.applicationId}:/oauthredirect` })`
// internally — see node_modules/expo-auth-session/build/providers/Google.js
// — so for this app the redirect URI Google sends Chrome back to is
// `me.ethanasm.showbook:/oauthredirect`.
//
// On iOS, Expo's scheme config plugin automatically appends
// `ios.bundleIdentifier` to CFBundleURLSchemes ("Add the bundle identifier
// to the list of schemes for easier Google auth", in
// @expo/config-plugins build/ios/Scheme.js setScheme), so iOS catches the
// callback without any explicit scheme registration.
//
// On Android, the equivalent auto-append does NOT happen — the Android
// scheme plugin only registers what's in `expo.scheme` / `expo.android.scheme`.
// So the package name has to go in the scheme list explicitly; otherwise
// Chrome receives the redirect, finds nothing registered for
// `me.ethanasm.showbook://`, and falls through to its homepage. That's the
// symptom Brandon hit on his Play Store install on 2026-05-29 (and again
// after PR #464): Google sign-in completed, Chrome tried to redirect,
// Android had nothing registered to receive the callback, and the in-app
// browser session was lost on google.com.
//
// PR #464 registered the *reversed* Google client ID scheme
// (`com.googleusercontent.apps.<id>`) — that's what the native GIDSignIn /
// Google Sign-In Android SDKs use, NOT expo-auth-session. The redirect-URI
// logic in the provider source is unambiguous: it uses `applicationId`, with
// the reversed-client-id alternative explicitly commented out upstream.
const ANDROID_PACKAGE = 'me.ethanasm.showbook';

// E2E builds (and only E2E builds) target the loopback-only e2e backend
// stack through the emulator's host alias — EXPO_PUBLIC_API_URL is
// http://10.0.2.2:3004 (see infra/docker-compose.e2e.yml). Android
// API 28+ release builds block cleartext HTTP by default, which would
// fail every tRPC call with a network error before it left the device,
// so the e2e APK needs `android:usesCleartextTraffic="true"` in its
// manifest. Gated on EXPO_PUBLIC_E2E_MODE exactly like the auth bypass
// in lib/auth.ts: TestFlight / Play Store builds never set it, so the
// shipped manifest keeps the strict HTTPS-only policy.
const IS_E2E_BUILD = process.env.EXPO_PUBLIC_E2E_MODE === '1';

const withE2EAndroidCleartext: ConfigPlugin = (cfg) =>
  withAndroidManifest(cfg, (manifestCfg) => {
    const application = manifestCfg.modResults.manifest.application?.[0];
    if (application) {
      application.$['android:usesCleartextTraffic'] = 'true';
    }
    return manifestCfg;
  });

// ── iOS scene life cycle ─────────────────────────────────────────────────
// iOS 27 stops an app built with its SDK at launch unless the app adopts the
// UIKit scene life cycle ("UIScene life cycle is required for apps built
// with this SDK"). Expo SDK 57 ships the scene delegate
// (`ExpoAppSceneDelegate`, `EXExpoAppSceneDelegate` to Objective-C) but its
// prebuild template still creates the window in the app delegate and
// declares no scene manifest. withIosSceneLifecycle declares the manifest
// and hands window creation to the scene delegate, which builds the window
// from the connecting UIWindowScene. The window then follows the scene's
// size, so an iPhone Duo moving between its outer and inner screens (or an
// iPad resizing a window) reaches `useLayout` as a size change.
//
// The helpers live here rather than in lib/ because the Expo config loader
// transpiles only this file; a `.ts` import from it would need Node's own
// TypeScript loader (22.18+). lib/__tests__/ios-scene-lifecycle.test.ts
// imports them from this module.

export const SCENE_DELEGATE_CLASS = 'EXExpoAppSceneDelegate';
export const SCENE_CONFIGURATION_NAME = 'Default Configuration';

export interface SceneManifest {
  UIApplicationSupportsMultipleScenes: boolean;
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: {
      UISceneConfigurationName: string;
      UISceneDelegateClassName: string;
    }[];
  };
}

/** One window scene, delegated to Expo's scene delegate. */
export function sceneManifest(): SceneManifest {
  return {
    UIApplicationSupportsMultipleScenes: false,
    UISceneConfigurations: {
      UIWindowSceneSessionRoleApplication: [
        {
          UISceneConfigurationName: SCENE_CONFIGURATION_NAME,
          UISceneDelegateClassName: SCENE_DELEGATE_CLASS,
        },
      ],
    },
  };
}

/** The Info.plist with `UIApplicationSceneManifest` set; other keys are kept. */
export function withSceneManifest<T extends Record<string, unknown>>(
  infoPlist: T,
): T & { UIApplicationSceneManifest: SceneManifest } {
  return { ...infoPlist, UIApplicationSceneManifest: sceneManifest() };
}

const SCENE_ERROR_PREFIX = 'withIosSceneLifecycle: AppDelegate.swift';
const SCENE_ERROR_SUFFIX = '; update the scene life cycle helpers in app.config.ts for the new template.';
const FACTORY_PROVIDER = 'ExpoReactNativeFactoryProvider';
const CLASS_DECLARATION = /class AppDelegate: ExpoAppDelegate(?:, ExpoReactNativeFactoryProvider)? \{/;
// The template's window setup: create a window from the main screen and start
// React Native into it. Under the scene life cycle the scene delegate does both.
const WINDOW_SETUP =
  /\n[ \t]*#if os\(iOS\) \|\| os\(tvOS\)\n[ \t]*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n[ \t]*factory\.startReactNative\([\s\S]*?\)\n[ \t]*#endif\n/;

/**
 * Rewrite the prebuild template's `AppDelegate.swift` for the scene life
 * cycle: conform to `ExpoReactNativeFactoryProvider`, so the scene delegate
 * can reach the React Native factory, and drop the window setup, which the
 * scene delegate now owns. Idempotent.
 *
 * Checks the result as well as the input: it throws unless the class is
 * recognised, nothing else still starts React Native (it would start twice),
 * and the factory is still stored in `reactNativeFactory`, where the scene
 * delegate reads it (Expo hits a fatalError at launch without it). A
 * template change then fails prebuild instead of shipping a broken app.
 */
export function adoptSceneLifecycleInAppDelegate(source: string): string {
  if (!CLASS_DECLARATION.test(source)) {
    throw new Error(`${SCENE_ERROR_PREFIX} no longer declares \`class AppDelegate: ExpoAppDelegate\`${SCENE_ERROR_SUFFIX}`);
  }
  const next = source
    .replace(CLASS_DECLARATION, `class AppDelegate: ExpoAppDelegate, ${FACTORY_PROVIDER} {`)
    .replace(WINDOW_SETUP, '\n');
  if (/UIWindow\(/.test(next) || /startReactNative\(/.test(next)) {
    throw new Error(`${SCENE_ERROR_PREFIX} still creates a window or starts React Native in a shape this transform does not recognise${SCENE_ERROR_SUFFIX}`);
  }
  if (!/\breactNativeFactory\s*=/.test(next)) {
    throw new Error(`${SCENE_ERROR_PREFIX} no longer stores the factory in \`reactNativeFactory\`, where the scene delegate reads it${SCENE_ERROR_SUFFIX}`);
  }
  return next;
}

const withIosSceneLifecycle: ConfigPlugin = (cfg) =>
  withAppDelegate(
    withInfoPlist(cfg, (plistCfg) => {
      plistCfg.modResults = withSceneManifest(plistCfg.modResults);
      return plistCfg;
    }),
    (delegateCfg) => {
      if (delegateCfg.modResults.language !== 'swift') {
        throw new Error('withIosSceneLifecycle expects a Swift AppDelegate');
      }
      delegateCfg.modResults.contents = adoptSceneLifecycleInAppDelegate(
        delegateCfg.modResults.contents,
      );
      return delegateCfg;
    },
  );

// GWP-ASan off for every Android build (`android:gwpAsanMode="never"`).
//
// Android 14+ turns on "recoverable" GWP-ASan for a random fraction of
// launches of any app whose manifest doesn't set gwpAsanMode (hence the
// crash is intermittent). When a sampled free() runs on a Hermes
// fiber stack (Boost.Context `hoost_make_fcontext`), GWP-ASan's own
// backtrace recorder walks the frame-pointer chain off the end of that
// stack and SIGSEGVs: android_unsafe_frame_pointer_chase ->
// gwp_asan::...::RecordBacktrace -> deallocate -> libhermesvm.so ->
// hoost_make_fcontext. Not a memory bug in our code or in Hermes; the
// detector itself crashes, so "recoverable" mode doesn't save the process.
// Seen at cold launch in mobile e2e run 48670679266 (API 34 x86_64
// emulator).
//
// No upstream fix covers us: facebook/hermes#1874 changed make_fcontext
// on static_h only, the 250829098.x cherry-pick (#2229) was closed
// unmerged after still crashing, and facebook/hermes#2225 (open) reports
// the same crash on RN 0.88.1 / Hermes 260318099.0.5. Revisit when #2225
// closes with a fix in a Hermes we ship.
//
// What we give up: GWP-ASan's low-rate heap-error sampling. We ship no
// first-party native code, and the reports it would produce
// (third-party .so) aren't something we can act on. Applied to all
// builds, not just e2e: every report so far is x86_64, but store users on
// Android 14+ run the same sampler, and upstream's own fix (#1874) also
// patched arm64's make_fcontext (it leaves the frame-pointer slot
// uninitialised), so phones aren't known to be safe.
const withGwpAsanDisabled: ConfigPlugin = (cfg) =>
  withAndroidManifest(cfg, (manifestCfg) => {
    const application = manifestCfg.modResults.manifest.application?.[0];
    if (application) {
      (application.$ as Record<string, string>)['android:gwpAsanMode'] = 'never';
    }
    return manifestCfg;
  });

// ── Store-build trims (Android) ──────────────────────────────────────────
// EAS store builds spent ~20 of their ~22 min in Gradle, mostly compiling
// the native modules' C++ for four ABIs and running Android lint's
// release-only "vital" checks. Two trims, applied only when the EAS profile
// sets SHOWBOOK_ANDROID_STORE_BUILD=1 (preview-store and production in
// eas.json):
//
// - ARM ABIs only. Play serves each phone a single ABI and phones are ARM;
//   x86 / x86_64 are for emulators and x86 ChromeOS devices (many of which
//   can still run ARM apps through translation; check Play Console's
//   "devices no longer supported" count after an upload). The
//   emulator-facing profiles (preview, e2e) and mobile-e2e's local x86_64
//   build don't set the flag.
// - Skip lintVital*. Store builds were the only place Android lint ran
//   (mobile-e2e already passes `-x lintVital*`), so this is a deliberate
//   trade: CI's ESLint + tsc gate the code, and after native dependency
//   bumps run `./gradlew :app:lintRelease` locally from a prebuilt
//   android/ dir.
const IS_STORE_BUILD = process.env.SHOWBOOK_ANDROID_STORE_BUILD === '1';
const STORE_ABIS = 'armeabi-v7a,arm64-v8a';
const LINT_VITAL_MARKER = '// showbook: skip lintVital on store builds';

const withStoreAbis: ConfigPlugin = (cfg) =>
  withGradleProperties(cfg, (gradleCfg) => {
    const props = gradleCfg.modResults;
    const existing = props.find(
      (item) => item.type === 'property' && item.key === 'reactNativeArchitectures',
    );
    if (existing && existing.type === 'property') {
      existing.value = STORE_ABIS;
    } else {
      props.push({ type: 'property', key: 'reactNativeArchitectures', value: STORE_ABIS });
    }
    return gradleCfg;
  });

const withoutLintVital: ConfigPlugin = (cfg) =>
  withProjectBuildGradle(cfg, (gradleCfg) => {
    if (!gradleCfg.modResults.contents.includes(LINT_VITAL_MARKER)) {
      gradleCfg.modResults.contents += `
${LINT_VITAL_MARKER}
subprojects {
  tasks.matching { it.name.startsWith("lintVital") }.configureEach { enabled = false }
}
`;
    }
    return gradleCfg;
  });

const config: ExpoConfig = {
  name: 'Showbook',
  slug: 'showbook',
  owner: 'ethanasm',
  // `runtimeVersion: { policy: 'appVersion' }` (below) derives the
  // expo-updates runtime version from this string. Bumped 0.1.0 -> 0.1.1
  // with the SDK 55 -> 56 upgrade in #465 (which would otherwise leave the
  // version unchanged across an incompatible native ABI break): the
  // unbumped runtime meant OTA bundles compiled against SDK 56 APIs were
  // being shipped to SDK-55 native binaries still installed on devices
  // (iOS preview installs that hadn't been resubmitted, since iOS auto-
  // submit isn't wired). Bumping the version flips the runtime, so
  // expo-updates on the old binary refuses the incompatible bundle and
  // falls back to its embedded JS — a stale-but-consistent state instead
  // of a half-broken cross-SDK overlay. New SDK 56 builds land on 0.1.1
  // and pick up OTAs normally.
  version: '0.8.1',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: ['showbook', ANDROID_PACKAGE],
  userInterfaceStyle: 'automatic',
  // Splash is configured via the `expo-splash-screen` plugin below (the
  // canonical wiring as of SDK 56, which dropped the legacy top-level
  // `splash` key from ExpoConfig). The plugin carries the same image /
  // backgroundColor plus the dark variant.
  ios: {
    bundleIdentifier: 'me.ethanasm.showbook',
    supportsTablet: true,
    // ios.config must always be a defined object — Expo SDK 55's
    // withUsesNonExemptEncryption plugin does `'usesNonExemptEncryption' in
    // config.ios.config` and crashes if it's undefined. usesNonExemptEncryption
    // is the canonical place to declare the encryption-export answer; Expo
    // mirrors it into Info.plist as ITSAppUsesNonExemptEncryption.
    config: {
      usesNonExemptEncryption: false,
    },
    // iPhone stays portrait-locked (matches the top-level `orientation`
    // above); iPad gets all four orientations so the M6.C three-pane
    // landscape layout has somewhere to live. The `~ipad` suffix is the
    // standard Info.plist device-class override.
    infoPlist: {
      UISupportedInterfaceOrientations: [
        'UIInterfaceOrientationPortrait',
      ],
      'UISupportedInterfaceOrientations~ipad': [
        'UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
      // Showbook only uses standard HTTPS — no custom crypto. Declaring
      // this here keeps App Store Connect from blocking TestFlight builds
      // on the manual "Export Compliance" question per submission.
      ITSAppUsesNonExemptEncryption: false,
      // Local dev hits the Next.js dev server on localhost from the iOS
      // simulator. Keep this scoped to localhost so production network policy
      // stays strict.
      NSAppTransportSecurity: {
        NSAllowsLocalNetworking: true,
        NSExceptionDomains: {
          localhost: {
            NSIncludesSubdomains: true,
            NSExceptionAllowsInsecureHTTPLoads: true,
          },
        },
      },
      // Register `.pkpass` (Apple Wallet pass) as a document type
      // Showbook can open. Adds Showbook to the iOS share sheet for
      // pkpass files; LSHandlerRank=Alternate keeps the system Wallet
      // app as the default opener so a tap on a pass still adds it to
      // Wallet by default. Groundwork for a future share-sheet .pkpass
      // import (plan lives in the knowledge vault).
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: 'Apple Wallet Pass',
          LSItemContentTypes: ['com.apple.pkpass'],
          CFBundleTypeRole: 'Viewer',
          LSHandlerRank: 'Alternate',
        },
      ],
      // Declaring CFBundleDocumentTypes without these triggers App
      // Store Connect warning ITMS-90737 ("Missing Document
      // Configuration") on every delivery. Both are honestly NO:
      // Showbook has no UIDocumentBrowserViewController, and the
      // wallet import reads the shared pkpass once from the
      // share-sheet inbox copy (unzip → parse → discard) rather
      // than editing documents in place.
      UISupportsDocumentBrowser: false,
      LSSupportsOpeningDocumentsInPlace: false,
      // iOS 9+ requires every URL scheme passed to `canOpenURL` to be
      // declared here, otherwise the call returns false even when the
      // target app is installed. `spotify` powers the native handoff
      // from the Hype / Heard playlist cards via `buildSpotifyOpenPlan`
      // (`spotify://playlist/{id}`); `comgooglemaps` powers the "Open
      // in Google Maps" button on the venue detail hero
      // (`buildGoogleMapsOpenPlan`); without these iOS silently falls
      // back to the in-app browser.
      LSApplicationQueriesSchemes: ['spotify', 'comgooglemaps'],
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#0C0C0C',
    },
    // Strip the legacy library-wide read permissions from the autolinked
    // manifest. expo-image-picker still declares them for Android <= 12
    // compatibility, but Showbook's flow only invokes the system photo
    // picker (Android 13+ PhotoPicker / iOS PHPicker), which returns
    // URIs scoped to the user's explicit selection and doesn't need a
    // library-wide grant. Play's Photo and Video Permissions policy
    // rejects READ_MEDIA_* for one-time / infrequent attach flows like
    // ours; blocking here keeps the manifest aligned with how the app
    // actually behaves at runtime.
    blockedPermissions: [
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_EXTERNAL_STORAGE',
    ],
  },
  plugins: [
    'expo-router',
    'expo-font',
    'expo-secure-store',
    // The plugin props are the ONLY live path for the Android Maps key on
    // SDK 56 — see the GOOGLE_MAPS_API_KEY comment block above. An empty
    // string (key unset) makes the plugin strip the manifest meta-data,
    // matching the old key-less behaviour.
    ['react-native-maps', { androidGoogleMapsApiKey: GOOGLE_MAPS_API_KEY }],
    [
      'expo-splash-screen',
      {
        // splash.png is a *tightly-framed* gold-on-black brand mark (ticket +
        // "showbook" wordmark + tagline filling the canvas — see
        // assets/logo-mocks/_build_assets.py make_splash). expo-splash-screen
        // renders `image` as a centered logo sized by `imageWidth` (dp) and
        // centered on `backgroundColor` — NOT full-bleed. `imageWidth` keeps
        // the mark a moderate, centered size (~half a phone's width); do NOT
        // add `enableFullScreenImage_legacy` — it forces iOS into full-screen
        // aspect-fit, which blows the logo up to the full width.
        //
        // `image` MUST stay set. withAndroidSplashStyles unconditionally emits
        // `windowSplashScreenAnimatedIcon -> @drawable/splashscreen_logo`, but
        // that drawable is only generated when an image is present — an
        // image-less config fails the release Android build at
        // `processReleaseResources` ("resource drawable/splashscreen_logo not
        // found"). To make the splash blank, point at a blank image; don't drop
        // the key.
        image: './assets/splash.png',
        // Keep in sync with SPLASH_IMAGE_WIDTH in lib/splash.ts (BrandSplash's
        // box) — app.config.ts can't import it (the Expo config loader doesn't
        // resolve transitive .ts imports), so the coupling is enforced by
        // lib/__tests__/splash.test.ts instead.
        imageWidth: 200,
        backgroundColor: '#0C0C0C',
        resizeMode: 'contain',
        // Dark-mode variant. Kicks in when userInterfaceStyle resolves
        // to `dark`. Showbook is dark-everywhere so this differs only
        // in the explicit `backgroundColor` hint to native splash; the
        // asset is already gold-on-#0C0C0C so it reuses the same file.
        dark: {
          image: './assets/splash.png',
          imageWidth: 200, // keep in sync with SPLASH_IMAGE_WIDTH (see above)
          backgroundColor: '#0C0C0C',
          resizeMode: 'contain',
        },
        // Android 12+ always clips the native splash icon
        // (`windowSplashScreenAnimatedIcon`) into a circular mask. splash.png
        // is a rectangle with the #0C0C0C background baked in, so the OS
        // splash showed it as a clipped dark disc — a visible ring flash
        // before <BrandSplash/> mounted. Android therefore gets its own
        // asset: ticket mark only, transparent background, padded to fit the
        // 2/3-diameter masked safe zone (see make_android_splash_icon in
        // assets/logo-mocks/_build_assets.py). imageWidth / backgroundColor /
        // resizeMode inherit from the root props above; iOS (no mask) keeps
        // splash.png.
        android: {
          image: './assets/splash-icon-android.png',
          dark: {
            image: './assets/splash-icon-android.png',
          },
        },
      },
    ],
    [
      'expo-image-picker',
      {
        // Permission strings shown by iOS when the user is asked to grant
        // access to photo library / camera. The picker is launched from the
        // M4 upload sheet to attach photos and video to a past show.
        photosPermission:
          'Showbook needs access to your photos so you can add memories from shows you\'ve attended.',
        cameraPermission:
          'Showbook needs access to your camera so you can capture moments from shows you\'ve attended.',
      },
    ],
    // Local Expo Module wrapping the Spotify App Remote SDK. The plugin
    // injects `SpotifyClientID` into Info.plist, pins the SpotifyiOS
    // pod, and declares `com.spotify.music` in `<queries>` for Android
    // API 30+. Module source lives in `modules/showbook-spotify-sdk/`.
    './modules/showbook-spotify-sdk/plugin/index.js',
  ],
  experiments: {
    typedRoutes: true,
  },
  updates: {
    url: 'https://u.expo.dev/24b77f4d-8ac8-4fac-9920-3ee9155e51f6',
  },
  runtimeVersion: {
    policy: 'appVersion',
  },
  extra: {
    eas: {
      projectId: '24b77f4d-8ac8-4fac-9920-3ee9155e51f6',
    },
  },
};

// Config plugins are plain `config → config` functions, so the inline
// mods are applied to the export directly rather than via the `plugins`
// array (whose ExpoConfig type models app.json and only admits string /
// tuple entries). The GWP-ASan and scene life cycle mods apply to every
// build; the store-build trims only when SHOWBOOK_ANDROID_STORE_BUILD=1;
// the cleartext mod only to e2e builds, so it never exists in a store
// build's plugin graph.
const withPlatformMods = withIosSceneLifecycle(withGwpAsanDisabled(config));
const withNativeMods = IS_STORE_BUILD
  ? withoutLintVital(withStoreAbis(withPlatformMods))
  : withPlatformMods;

export default IS_E2E_BUILD ? withE2EAndroidCleartext(withNativeMods) : withNativeMods;
