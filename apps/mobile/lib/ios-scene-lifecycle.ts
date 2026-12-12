/**
 * Adopt the UIKit scene life cycle on iOS.
 *
 * UIKit stops an app built with the iOS 27 SDK at launch unless it adopts
 * the scene life cycle ("UIScene life cycle is required for apps built with
 * this SDK"). Expo SDK 57 ships the scene delegate (`ExpoAppSceneDelegate`,
 * exported to Objective-C as `EXExpoAppSceneDelegate`) but its prebuild
 * template still creates the window in the app delegate and declares no
 * scene manifest. These transforms close the gap; `app.config.ts` applies
 * them at prebuild through `withInfoPlist` and `withAppDelegate`.
 *
 * The scene delegate creates the window from the connecting `UIWindowScene`,
 * so the window follows the scene's size: a resize (iPad multitasking, the
 * two screens of a foldable iPhone) reaches React Native as a window size
 * change, which `useLayout` in `lib/responsive.ts` turns into a new layout.
 *
 * Pure string and object transforms with no react-native import, so they run
 * in the config evaluation and in the Node test runner alike.
 */

export const SCENE_DELEGATE_CLASS = 'EXExpoAppSceneDelegate';
export const SCENE_CONFIGURATION_NAME = 'Default Configuration';

export interface SceneConfiguration {
  UISceneConfigurationName: string;
  UISceneDelegateClassName: string;
}

export interface SceneManifest {
  UIApplicationSupportsMultipleScenes: boolean;
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: SceneConfiguration[];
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
 * scene delegate now owns. Idempotent. Throws when the template no longer
 * has the expected shape, so a template change fails prebuild instead of
 * shipping an app that iOS 27 refuses to launch.
 */
export function adoptSceneLifecycleInAppDelegate(source: string): string {
  if (!CLASS_DECLARATION.test(source)) {
    throw new Error(
      'ios-scene-lifecycle: AppDelegate.swift no longer declares `class AppDelegate: ExpoAppDelegate`; update lib/ios-scene-lifecycle.ts for the new template.',
    );
  }
  let next = source.replace(CLASS_DECLARATION, `class AppDelegate: ExpoAppDelegate, ${FACTORY_PROVIDER} {`);
  if (WINDOW_SETUP.test(next)) {
    next = next.replace(WINDOW_SETUP, '\n');
  } else if (/UIWindow\(frame:/.test(next) || /factory\.startReactNative\(/.test(next)) {
    throw new Error(
      'ios-scene-lifecycle: AppDelegate.swift still creates its own window in a shape this transform does not recognise; update lib/ios-scene-lifecycle.ts for the new template.',
    );
  }
  return next;
}
