/** Android sells nothing, so Google's billing library and permission stay out of it. */
module.exports = {
  dependencies: {
    'react-native-purchases': { platforms: { android: null } },
  },
};
