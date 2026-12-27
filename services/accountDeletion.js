// Delete user-owned records before the account itself, so a failure can be
// retried while the user can still sign in. This is not a database transaction.
const User = require('../models/User');
const ownedModels = [
  require('../models/Journal'), require('../models/Memory'), require('../models/PsychThread'),
  require('../models/MindState'), require('../models/Goal'), require('../models/TradingSystem'),
  require('../models/ScoreSnapshot'), require('../models/Drawing'), require('../models/BlockchainActivity'),
  require('../models/ConsentRecord'), require('../models/DisciplineCredential'),
  require('../models/WalletConnectNonce'), require('../models/ConnectedWallet')
];

async function deleteAccountData(userId) {
  if (!userId) throw new Error('Missing account id');
  for (const Model of ownedModels) await Model.deleteMany({ userId });
  // Wallets now owned by someone else can retain a reference to the old owner.
  await require('../models/ConnectedWallet').updateMany({ previousUserId: userId }, { $set: { previousUserId: null } });
  await User.findByIdAndDelete(userId);
}
module.exports = { deleteAccountData, ownedModels };
