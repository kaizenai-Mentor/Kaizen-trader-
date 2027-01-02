'use strict';

// Only call after validating the destructive test URI and acknowledgement.
async function prepareLiveJourney(mongoose, uri, loadApp) {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  return loadApp();
}

module.exports = { prepareLiveJourney };
