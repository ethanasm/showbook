/**
 * The iOS scene life cycle helpers in app.config.ts: the Info.plist scene
 * manifest and the AppDelegate rewrite onto Expo's scene delegate. They live
 * in app.config.ts because the Expo config loader only transpiles that file.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

import appConfig, {
  SCENE_CONFIGURATION_NAME,
  SCENE_DELEGATE_CLASS,
  adoptSceneLifecycleInAppDelegate,
  sceneManifest,
  withSceneManifest,
} from '../../app.config.js';

// The AppDelegate.swift inside the installed expo package's prebuild
// template, so an Expo bump that changes the template fails here rather
// than at prebuild on EAS.
function installedTemplateAppDelegate(): string {
  const tgz = createRequire(import.meta.url).resolve('expo/template.tgz');
  return execFileSync('tar', ['-xzOf', tgz, 'package/ios/HelloWorld/AppDelegate.swift'], {
    encoding: 'utf8',
  });
}

// A copy of the AppDelegate.swift Expo SDK 57's prebuild template generates.
const TEMPLATE_APP_DELEGATE = `internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

describe('sceneManifest', () => {
  it('declares one window scene handled by the Expo scene delegate', () => {
    assert.deepEqual(sceneManifest(), {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: SCENE_CONFIGURATION_NAME,
            UISceneDelegateClassName: 'EXExpoAppSceneDelegate',
          },
        ],
      },
    });
    assert.equal(SCENE_DELEGATE_CLASS, 'EXExpoAppSceneDelegate');
  });
});

describe('withSceneManifest', () => {
  it('adds the manifest and keeps the other keys', () => {
    const plist = { CFBundleName: 'Showbook', UIRequiresFullScreen: false };
    const next = withSceneManifest(plist);
    assert.equal(next.CFBundleName, 'Showbook');
    assert.equal(next.UIRequiresFullScreen, false);
    assert.deepEqual(next.UIApplicationSceneManifest, sceneManifest());
    assert.equal('UIApplicationSceneManifest' in plist, false, 'input is not mutated');
  });

  it('replaces a stale manifest', () => {
    const next = withSceneManifest({ UIApplicationSceneManifest: { stale: true } });
    assert.deepEqual(next.UIApplicationSceneManifest, sceneManifest());
  });
});

describe('adoptSceneLifecycleInAppDelegate', () => {
  it('conforms the app delegate to ExpoReactNativeFactoryProvider', () => {
    const out = adoptSceneLifecycleInAppDelegate(TEMPLATE_APP_DELEGATE);
    assert.match(out, /class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider \{/);
  });

  it('drops the window setup, which the scene delegate owns', () => {
    const out = adoptSceneLifecycleInAppDelegate(TEMPLATE_APP_DELEGATE);
    assert.doesNotMatch(out, /UIWindow\(frame:/);
    assert.doesNotMatch(out, /startReactNative/);
    assert.doesNotMatch(out, /#if os\(iOS\) \|\| os\(tvOS\)/);
    // The factory is still created and kept for the scene delegate.
    assert.match(out, /reactNativeFactory = factory/);
    assert.match(out, /var window: UIWindow\?/);
    assert.match(out, /return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\)/);
  });

  it('is idempotent', () => {
    const once = adoptSceneLifecycleInAppDelegate(TEMPLATE_APP_DELEGATE);
    assert.equal(adoptSceneLifecycleInAppDelegate(once), once);
  });

  it('throws when the class declaration changed', () => {
    assert.throws(
      () => adoptSceneLifecycleInAppDelegate('class AppDelegate: RCTAppDelegate {\n}\n'),
      /no longer declares/,
    );
  });

  it('throws when the window is created in an unrecognised shape', () => {
    const changed = TEMPLATE_APP_DELEGATE.replace('#if os(iOS) || os(tvOS)\n', '').replace('#endif\n', '');
    assert.throws(() => adoptSceneLifecycleInAppDelegate(changed), /still creates a window/);
  });

  it('throws when React Native is still started some other way', () => {
    const changed = TEMPLATE_APP_DELEGATE.replace(
      '    return super.application(',
      '    reactNativeFactory?.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)\n    return super.application(',
    );
    assert.throws(() => adoptSceneLifecycleInAppDelegate(changed), /starts React Native/);
  });

  it('throws when the factory is no longer stored for the scene delegate', () => {
    const changed = TEMPLATE_APP_DELEGATE.replace('    reactNativeFactory = factory\n', '');
    assert.throws(() => adoptSceneLifecycleInAppDelegate(changed), /reactNativeFactory/);
  });

  it("rewrites the installed expo package's template", () => {
    const out = adoptSceneLifecycleInAppDelegate(installedTemplateAppDelegate());
    assert.match(out, /class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider \{/);
    assert.doesNotMatch(out, /startReactNative/);
    assert.match(out, /reactNativeFactory = factory/);
  });
});

describe('app config', () => {
  it('registers the Info.plist and AppDelegate mods', () => {
    const ios = (appConfig as { mods?: { ios?: Record<string, unknown> } }).mods?.ios ?? {};
    assert.equal(typeof ios.infoPlist, 'function');
    assert.equal(typeof ios.appDelegate, 'function');
  });
});
