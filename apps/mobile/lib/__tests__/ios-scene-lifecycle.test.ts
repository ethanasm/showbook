import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENE_CONFIGURATION_NAME,
  SCENE_DELEGATE_CLASS,
  adoptSceneLifecycleInAppDelegate,
  sceneManifest,
  withSceneManifest,
} from '../ios-scene-lifecycle';

// The AppDelegate.swift that Expo SDK 57's prebuild template generates.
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
    assert.throws(() => adoptSceneLifecycleInAppDelegate(changed), /still creates its own window/);
  });
});
