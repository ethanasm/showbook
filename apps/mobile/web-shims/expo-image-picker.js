// Image picker for the web target: cancelled, unless a test left a picture's
// data URL in `window.__pickedImage`.

const MediaTypeOptions = { All: 'All', Images: 'Images', Videos: 'Videos' };
const MediaType = { Images: 'images', Videos: 'videos' };
const PermissionStatus = {
  GRANTED: 'granted',
  DENIED: 'denied',
  UNDETERMINED: 'undetermined',
};

async function launchImageLibraryAsync(_options) {
  const uri = typeof window === 'undefined' ? undefined : window.__pickedImage;
  if (!uri) return { canceled: true, assets: null };
  const [head, base64] = uri.split(',');
  return { canceled: false, assets: [{ uri, base64, mimeType: head.slice(5).split(';')[0] }] };
}

async function launchCameraAsync(_options) {
  return { canceled: true, assets: null };
}

async function requestMediaLibraryPermissionsAsync() {
  return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
}

async function requestCameraPermissionsAsync() {
  return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
}

async function getMediaLibraryPermissionsAsync() {
  return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
}

async function getCameraPermissionsAsync() {
  return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
}

module.exports = {
  MediaTypeOptions,
  MediaType,
  PermissionStatus,
  launchImageLibraryAsync,
  launchCameraAsync,
  requestMediaLibraryPermissionsAsync,
  requestCameraPermissionsAsync,
  getMediaLibraryPermissionsAsync,
  getCameraPermissionsAsync,
};
