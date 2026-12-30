// Web shim for react-native-purchases (Apple's in-app purchases). A Playwright
// test puts its own store on `window.__appStore`; without one there is none.

export default typeof window === 'undefined' ? undefined : window.__appStore;
