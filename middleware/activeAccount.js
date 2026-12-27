// Do not let an old session continue to access the app after its account has
// been deleted. Database errors fail closed instead of treating the session as
// proof that the account still exists.
const User = require('../models/User');

module.exports = async function activeAccount(req, res, next) {
  if (!req.session || !req.session.user) return next();
  try {
    const exists = await User.exists({ _id: req.session.user.id });
    if (exists) return next();
    return req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.redirect('/auth/login');
    });
  } catch (_) {
    return res.status(503).send('Unable to verify your account right now. Please try again later.');
  }
};
