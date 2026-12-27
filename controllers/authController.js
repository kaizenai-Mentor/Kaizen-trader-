const User = require('../models/User');

function googleAuthError(code) {
  if (code === 'unavailable') return 'Google sign-in is not configured here. Please use email and password or try again later.';
  if (code === 'failed') return 'Google sign-in could not be completed. Please try again or use email and password.';
  return null;
}

// GET /auth/register
const getRegister = (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('register', {
    error: googleAuthError(req.query && req.query.google),
    step: 'join',
    query: req.query,
    username: req.query.username || '',
    email: req.query.email || ''
  });
};

// POST /auth/register
const postRegister = async (req, res) => {
  try {
    const { username, email, password, confirmPassword } = req.body;

    if (!username || !email || !password || !confirmPassword) {
      return res.render('register', {
        error: 'All fields are required',
        step: 'join',
        username, email
      });
    }

    // Terms consent is a hard gate (owner directive 18 Sep 2026):
    // no account is created until the box is ticked. Checked BEFORE any
    // database write; the browser-side `required` is convenience only.
    if (req.body.terms !== '1') {
      return res.render('register', {
        error: 'You must confirm you have read the Terms of Service and Privacy Policy before creating your account.',
        step: 'join',
        username, email
      });
    }

    if (password !== confirmPassword) {
      return res.render('register', {
        error: 'Passwords do not match',
        step: 'join',
        username, email
      });
    }

    if (password.length < 6) {
      return res.render('register', {
        error: 'Password must be at least 6 characters',
        step: 'join',
        username, email
      });
    }

    const existingUser = await User.findOne({
      $or: [{ email }, { username }]
    });

    if (existingUser) {
      return res.render('register', {
        error: 'Email or username already taken',
        step: 'join',
        username, email
      });
    }

    const referredBy = req.body.ref || null;

    const user = await User.create({
      username,
      email,
      password,
      isVerified: true,
      termsAcceptedAt: new Date(),
      authMethod: 'password',
      referredBy: referredBy || null,
      referralCode: username.toLowerCase().replace(/\s+/g, '-')
    });

    if (referredBy) {
      try {
        const referrer = await User.findOne({
          username: { $regex: new RegExp('^' + referredBy + '$', 'i') }
        });
        if (referrer) {
          await User.findByIdAndUpdate(referrer._id, {
            $inc: { referralCount: 1 }
          });
        }
      } catch(e) {
        console.error('Referral error:', e.message);
      }
    }

    req.session.user = {
      id: user._id,
      username: user.username,
      email: user.email,
      disciplineScore: user.disciplineScore,
      streak: user.streak,
      lang: 'en'
    };

    // JOIN done → RULES next (PRG)
    return res.redirect('/auth/onboarding/rules');

  } catch (error) {
    console.error('Register error:', error);
    res.render('register', {
      error: 'Something went wrong. Please try again.',
      step: 'join'
    });
  }
};

// POST /auth/verify-otp — kept for route compatibility but skipped
const verifyOTP = (req, res) => {
  res.redirect('/auth/register');
};

// POST /auth/onboarding — legacy 5-question flow retired in V2;
// send anyone still posting here to the guided system step.
const handleOnboarding = (req, res) => {
  if (!req.session.user) return res.redirect('/auth/register');
  res.redirect('/auth/onboarding/rules');
};

// GET /auth/onboarding/rules — RULES: build your first Trading System
const getOnboardingRules = (req, res) => {
  if (!req.session.user) return res.redirect('/auth/register');
  res.render('register', { error: null, step: 'rules', query: {} });
};

// POST /auth/onboarding/rules — save the guided first system, then PLAN
const postOnboardingRules = async (req, res) => {
  if (!req.session.user) return res.redirect('/auth/register');
  try {
    const TradingSystem = require('../models/TradingSystem');
    const user = await User.findById(req.session.user.id);
    if (!user) return res.redirect('/auth/login');
    const system = await TradingSystem.ensureForUser(user);

    const b = req.body;
    let coachProfile;
    try { if (b.coachProfileForm === '1') coachProfile = require('../services/coachProfile').fromForm(b); }
    catch (err) { return res.status(400).render('register', { error: err.message, step: 'rules', query: {}, formDraft: b }); }
    const lines = t => String(t || '').split('\n').map(s => s.trim()).filter(Boolean);
    const chosenMarket = (b.markets === 'CUSTOM' || b.markets === 'Multiple markets') && b.customMarkets
      ? String(b.customMarkets).trim()
      : String(b.markets || '').trim();
    if (chosenMarket) system.marketConditions = chosenMarket;
    const selectedHours = String(b.tradingHours || '').trim();
    const customHours = String(b.customTradingHours || '').trim();
    const tradingHours = (selectedHours === 'CUSTOM' || selectedHours === 'Multiple sessions') && customHours
      ? customHours : (selectedHours === 'CUSTOM' ? '' : selectedHours);
    if (tradingHours) system.tradingHours = tradingHours.slice(0, 200);
    system.setups = lines(b.setups).map(name => ({ name }));
    if (b.entryRules) system.entryRules = b.entryRules.trim();
    if (b.exitRules) system.exitRules = String(b.exitRules).trim().slice(0, 2000);
    if (b.noTradeConditions) system.noTradeConditions = lines(b.noTradeConditions).slice(0, 50);
    system.riskRules = {
      ...system.riskRules,
      riskPerTrade: (b.riskPerTrade || '').trim(),
      maxDailyTrades: (b.maxDailyTrades || '').trim(),
      dailyDrawdown: (b.dailyDrawdown || '').trim()
    };

    if (coachProfile) { Object.assign(user, coachProfile); await user.save(); }
    await system.saveAsNewVersion('First system — built during onboarding.');
    return res.redirect('/dashboard/sessions/new');
  } catch (error) {
    console.error('Onboarding rules error:', error.message);
    res.redirect('/dashboard/sessions/new');
  }
};

// POST /auth/onboarding/skip — blank system v1, refine later
const skipOnboardingRules = async (req, res) => {
  if (!req.session.user) return res.redirect('/auth/register');
  try {
    const TradingSystem = require('../models/TradingSystem');
    const user = await User.findById(req.session.user.id);
    if (user) await TradingSystem.ensureForUser(user);
  } catch (error) {
    console.error('Onboarding skip error:', error.message);
  }
  res.redirect('/dashboard');
};

// GET /auth/login
const getLogin = (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('login', { error: googleAuthError(req.query && req.query.google) });
};

// POST /auth/login
const postLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.render('login', { error: 'All fields are required' });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.render('login', { error: 'Invalid email or password' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.render('login', { error: 'Invalid email or password' });
    }

    req.session.user = {
      id: user._id,
      username: user.username,
      email: user.email,
      disciplineScore: user.disciplineScore,
      streak: user.streak,
      lang: 'en'
    };

    res.redirect('/dashboard');

  } catch (error) {
    console.error('Login error:', error);
    res.render('login', { error: 'Something went wrong. Please try again.' });
  }
};

// GET /auth/logout
const logout = (req, res) => {
  req.session.destroy((err) => {
    if (err) console.error('Logout error:', err);
    res.redirect('/');
  });
};

// POST /auth/change-password
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (newPassword !== confirmPassword) {
      return res.redirect('/dashboard?error=Passwords do not match');
    }

    const user = await User.findById(req.session.user.id);
    const isMatch = await user.comparePassword(currentPassword);

    if (!isMatch) {
      return res.redirect('/dashboard?error=Current password is incorrect');
    }

    user.password = newPassword;
    await user.save();

    res.redirect('/dashboard?success=Password updated');

  } catch (error) {
    console.error('Change password error:', error);
    res.redirect('/dashboard?error=Something went wrong');
  }
};

// GET /auth/delete-account: an explicit confirmation page, protected by a
// session-bound CSRF token. Never perform deletion on a GET request.
const getDeleteAccount = (req, res) => {
  const crypto = require('crypto');
  const token = crypto.randomBytes(32).toString('hex');
  req.session.deleteAccountToken = token;
  res.set('Cache-Control', 'no-store');
  res.render('delete-account', { deleteToken: token, error: null });
};

// POST /auth/delete-account
const deleteAccount = async (req, res) => {
  const crypto = require('crypto');
  const saved = req.session.deleteAccountToken;
  const supplied = req.body && req.body.deleteToken;
  const validToken = typeof saved === 'string' && typeof supplied === 'string' &&
    /^[0-9a-f]{64}$/.test(saved) && /^[0-9a-f]{64}$/.test(supplied) &&
    crypto.timingSafeEqual(Buffer.from(saved, 'hex'), Buffer.from(supplied, 'hex'));
  if (!validToken || !req.body || req.body.confirmation !== 'DELETE') {
    return res.status(400).send('Confirmation expired or was incomplete. Return to the account deletion page and try again.');
  }
  delete req.session.deleteAccountToken;
  try {
    await require('../services/accountDeletion').deleteAccountData(req.session.user.id);
    return req.session.destroy(err => {
      if (err) console.error('Account deletion: session cleanup failed');
      res.clearCookie('connect.sid');
      return res.redirect('/?deleted=true');
    });
  } catch (error) {
    console.error('Account deletion did not finish:', error.message);
    // Some user-owned records may already have been deleted; the account is
    // removed last so the user can normally retry or contact support.
    return res.status(500).render('delete-account', {
      deleteToken: null,
      error: 'Deletion did not finish. Some data may already have been removed. Return to this page to retry or contact support.'
    });
  }
};

module.exports = {
  getRegister,
  postRegister,
  verifyOTP,
  handleOnboarding,
  getOnboardingRules,
  postOnboardingRules,
  skipOnboardingRules,
  getLogin,
  postLogin,
  logout,
  changePassword,
  getDeleteAccount,
  deleteAccount
};
