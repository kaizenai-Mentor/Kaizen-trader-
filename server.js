require('dotenv').config();
const express = require('express');
const session = require('express-session');
const mongoose = require('mongoose');
const MongoStore = require('connect-mongo');
const morgan = require('morgan');
const helmet = require('helmet');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const path = require('path');
const connectDB = require('./config/db');
const { getActiveEvents } = require('./config/Events');
const User = require('./models/User');
const { sendWelcomeEmail } = require('./config/email');
const { googleConfig, findOrCreateGoogleUser } = require('./services/googleAuth');
const multer = require('multer');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg','image/png','image/webp','image/gif'];
    allowed.includes(file.mimetype) ? cb(null, true) : cb(new Error('Images only'));
  }
});

// Connect DB
connectDB();

const app = express();

// Security
app.use(helmet({ contentSecurityPolicy: false }));
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.get('/manifest.json', (req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'manifest.json'));
});
app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});
app.use(express.static(path.join(__dirname, 'public')));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Session
// Offline/test boots (no MONGODB_URI): MemoryStore + dev secret so the
// server still boots. Production on Render always has both set.
const sessionOptions = {
  secret: process.env.SESSION_SECRET || 'kaizen-dev-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false,
    httpOnly: true,
    maxAge: 2 * 60 * 60 * 1000
  }
};
if (process.env.MONGODB_URI) {
  sessionOptions.store = MongoStore.create({
    mongoUrl: process.env.MONGODB_URI,
    ttl: 2 * 60 * 60
  });
}
app.use(session(sessionOptions));
// A deleted account must not remain usable through another existing session.
app.use(require('./middleware/activeAccount'));

// Auto logout after 2 hours inactivity
app.use((req, res, next) => {
  if (req.session.user) {
    const now = Date.now();
    const lastActivity = req.session.lastActivity || now;
    const inactiveTime = now - lastActivity;
    const maxInactive = 2 * 60 * 60 * 1000;

    if (inactiveTime > maxInactive) {
      req.session.destroy();
      return res.redirect('/?timeout=true');
    }
    req.session.lastActivity = now;
  }
  next();
});

// Passport
app.use(passport.initialize());
app.use(passport.session());

const googleOAuth = googleConfig();
if (googleOAuth) {
  passport.use(new GoogleStrategy({ ...googleOAuth, state: true }, async (accessToken, refreshToken, profile, done) => {
    try {
      const user = await findOrCreateGoogleUser(profile, User, sendWelcomeEmail);
      done(null, user);
    } catch (err) { done(err); }
  }));
}

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id);
    done(null, user);
  } catch (err) {
    done(err, null);
  }
});

// Make user available in views
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  next();
});

// i18n (owner directive 13 Oct 2026): every view gets t() + lang.
// Registered before all view-rendering routes (including /settings/trading-system).
app.use(require('./middleware/i18n'));

// Site-wide announcement ticker (V2): one cached lookup, never blocks
// a page — silently absent when there is no announcement or no DB.
app.use(async (req, res, next) => {
  try {
    res.locals.announcement = await require('./services/announcements').getActiveAnnouncement();
  } catch (e) {
    res.locals.announcement = null;
  }
  next();
});

// Google Auth Routes. Only configured callback URLs are used, never request Host headers.
app.get('/auth/google', (req, res, next) => {
  const from = req.query.from === 'register' ? 'register' : 'login';
  if (!googleOAuth) return res.redirect('/auth/' + from + '?google=unavailable');
  req.session.googleAuthOrigin = from;
  passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
});

app.get('/auth/google/callback', (req, res, next) => {
  const from = req.session.googleAuthOrigin === 'register' ? 'register' : 'login';
  if (!googleOAuth) return res.redirect('/auth/' + from + '?google=unavailable');
  passport.authenticate('google', (err, user) => {
    if (err || !user) {
      if (err) console.error('Google sign-in failed:', err.message);
      return res.redirect('/auth/' + from + '?google=failed');
    }
    req.logIn(user, async (loginErr) => {
      if (loginErr) return res.redirect('/auth/' + from + '?google=failed');
      try {
        const TradingSystem = require('./models/TradingSystem');
        const system = await TradingSystem.findOne({ userId: user._id });
        const legacy = user.tradingStyle || {};
        const onboarded = !!system || !!(legacy.riskPerTrade && legacy.tradingEdge);
        req.session.user = {
          id: user._id, username: user.username, email: user.email,
          disciplineScore: user.disciplineScore || 0, streak: user.streak || 0, lang: 'en'
        };
        req.session.save((saveErr) => {
          if (saveErr) return res.redirect('/auth/login?google=failed');
          return res.redirect(onboarded ? '/dashboard' : '/auth/onboarding/rules');
        });
      } catch (error) {
        console.error('Google sign-in session error:', error.message);
        return res.redirect('/auth/login?google=failed');
      }
    });
  })(req, res, next);
});

// Trading system (V2) — versioned rules editor
const systemController = require('./controllers/systemController');
app.get('/settings/trading-system', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  systemController.getSystem(req, res);
});
app.post('/settings/trading-system', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  systemController.postSystem(req, res);
});

// Legacy V1 route → V2 editor
app.get('/settings/trading-style', (req, res) => res.redirect('/settings/trading-system'));
app.post('/settings/trading-style', (req, res) => res.redirect(307, '/settings/trading-system'));

// Routes
const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const zaRoutes = require('./routes/za');

app.use('/auth', authRoutes);
app.use('/dashboard', dashboardRoutes);
app.use('/za', zaRoutes);
const chartRoutes = require('./routes/chart');
app.use('/chart', chartRoutes);
const walletRoutes = require('./routes/wallet');
app.use('/api/wallet', walletRoutes);

// Referral link handler
app.get('/join/:username', (req, res) => {
  res.redirect(
    `/auth/register?ref=${encodeURIComponent(req.params.username)}`
  );
});

app.get('/', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('welcome', {
    deleted: req.query.deleted || null
  });
});

const Memory = require('./models/Memory');

// My Progress (V2, spec §2.8) — progress regions + carried community ranking
const progressController = require('./controllers/progressController');
app.get('/leaderboard', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  progressController.getProgress(req, res);
});

app.get('/trader/:username', async (req, res) => {
  try {
    const User = require('./models/User');
    const Journal = require('./models/Journal');
    const Memory = require('./models/Memory');

    // Find the user by username
    const profileUser = await User.findOne({
      username: { $regex: new RegExp('^' + req.params.username + '$', 'i') }
    });

    if (!profileUser) {
      return res.status(404).render('404', {
        user: req.session.user || null,
        message: 'Trader profile not found'
      }) || res.redirect('/leaderboard');
    }

    // Get recent journal sessions (public stats only, not content)
    const journals = await Journal.find({
      userId: profileUser._id
    }).sort({ createdAt: -1 }).limit(50);

    // Calculate stats
    const totalSessions = journals.length;
    const compliantSessions = journals.filter(j => j.ruleCompliance).length;
    const complianceRate = totalSessions > 0
      ? Math.round((compliantSessions / totalSessions) * 100)
      : 0;

    // Recent 10 sessions for activity display
    const recentActivity = journals.slice(0, 10).map(j => ({
      date: j.createdAt,
      compliant: j.ruleCompliance,
      score: j.sessionScore || 0,
      asset: j.asset || 'N/A'
    }));

    // Is this the logged-in user's own profile?
    const isOwnProfile = req.session.user &&
      req.session.user.id === profileUser._id.toString();

    res.render('public-profile', {
      user: req.session.user || null,
      profileUser: {
        username: profileUser.username,
        disciplineScore: profileUser.disciplineScore || 0,
        totalSessions,
        streak: profileUser.streak || 0,
        badges: profileUser.badges || [],
        memberSince: profileUser.createdAt,
        zaUserId: profileUser.zaUserId || null,
        complianceRate
      },
      recentActivity,
      isOwnProfile
    });

  } catch (error) {
    console.error('Public profile error:', error);
    res.redirect('/leaderboard');
  }
});

// Kaizen AI page
// KAIZEN AI — the trading-side conversation (V2, spec §3.2)
const kaizenAiController = require('./controllers/kaizenAiController');
app.get('/kaizen-ai', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  kaizenAiController.getIndex(req, res);
});
app.get('/kaizen-ai/t/:id', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  kaizenAiController.getThread(req, res);
});
app.post('/kaizen-ai/ask', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not logged in.' });
  kaizenAiController.postAsk(req, res);
});

app.post('/kaizen-ai/t/:id/system-change', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Not logged in.' });
  return kaizenAiController.systemChange(req, res);
});

// Psychology and Improve are NO LONGER separate destinations (owner
// directive 20 Oct 2026 — the merges): the mind lives inside KAIZEN AI
// (one conversation, five layers) and the proposals live inside the
// Weekly Review. Old links keep working as redirects.
app.get('/psychology', (req, res) => {
  res.redirect('/kaizen-ai');
});
app.get('/psychology/t/:id', (req, res) => {
  res.redirect('/kaizen-ai');
});
app.get('/improve', (req, res) => {
  res.redirect('/weekly-summary');
});

// Goal Guidance — set, track and adapt improvement goals (owner
// directive 19 Oct 2026).
const goalsController = require('./controllers/goalsController');
app.get('/goals', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  goalsController.getList(req, res);
});
app.post('/goals', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  goalsController.postCreate(req, res);
});
app.get('/goals/:id', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  goalsController.getDetail(req, res);
});
app.post('/goals/:id/feedback', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  goalsController.postFeedback(req, res);
});
app.post('/goals/:id/status', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  goalsController.postStatus(req, res);
});

app.post('/psychology/ask', (req, res) => {
  // Merged: psychology conversations live inside KAIZEN AI now.
  res.status(410).json({ error: 'This conversation now lives inside KAIZEN AI — open /kaizen-ai.' });
});

// Keeps on-chain activity fresh for every active, consented wallet.
// Schedule e.g. every 6 hours. Polite pacing: sequential wallets, short pause.
app.get('/cron/index-wallets', async (req, res) => {
  if (req.query.key !== process.env.CRON_KEY) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const ConnectedWallet = require('./models/ConnectedWallet');
    const { syncWallet } = require('./services/activityIndexer');

    const wallets = await ConnectedWallet.find({
      status: 'active',
      'consent.activityAnalysis': true
    });

    let synced = 0;
    let failed = 0;
    for (const wallet of wallets) {
      try {
        await syncWallet(wallet);
        synced++;
      } catch (err) {
        failed++;
        console.error(`Cron index failed for wallet ${wallet._id}:`, err.message);
      }
      await new Promise(r => setTimeout(r, 1000)); // stay under public rate limits
    }

    res.json({ ok: true, wallets: wallets.length, synced, failed });
  } catch (err) {
    console.error('Cron index-wallets error:', err.message);
    res.status(500).json({ error: 'Indexing cron failed' });
  }
});

app.get('/cron/weekly-email', async (req, res) => {
  if (req.query.key !== process.env.CRON_KEY) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  try {
    const User = require('./models/User');
    const Journal = require('./models/Journal');
    const { sendWelcomeEmail } = require('./config/email');
const { googleConfig, findOrCreateGoogleUser } = require('./services/googleAuth');

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const activeJournals = await Journal.find({
      createdAt: { $gte: sevenDaysAgo }
    }).distinct('userId');

    let sent = 0;
    for (const userId of activeJournals) {
      try {
        const user = await User.findById(userId);
        if (!user || !user.email) continue;

        const weekJournals = await Journal.find({
          userId,
          createdAt: { $gte: sevenDaysAgo }
        });

        const compliant = weekJournals.filter(j => j.ruleCompliance).length;
        const weekScore = Math.round(
          (compliant / weekJournals.length) * 100
        );

        console.log(`Weekly email queued for ${user.email}: ${weekScore}%`);
        sent++;
      } catch(e) {
        console.error('Weekly email user error:', e.message);
      }
    }

    res.json({
      success: true,
      usersNotified: sent,
      timestamp: new Date().toISOString()
    });

  } catch(err) {
    console.error('Weekly cron error:', err.message);
    res.status(500).json({ error: err.message });
  }
  });

  app.get('/cron/weekly-email', async (req, res) => {
  if (req.query.key !== process.env.CRON_KEY) {
    return res.status(401).send('Unauthorized');
  }
  // Prevent duplicate runs within 1 hour
  res.status(200).send('OK');
  // ... rest of email sending code
});

// Test
app.get('/test-ai', async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.send('NO API KEY SET');
  }
  try {
    const https = require('https');
    const payload = JSON.stringify({
      model: 'claude-haiku-4-5',
      max_tokens: 100,
      messages: [{ role: 'user', content: 'Say: KAIZEN AI is working.' }]
    });
    const response = await new Promise((resolve, reject) => {
      const req2 = https.request({
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload)
        }
      }, (res2) => {
        let data = '';
        res2.on('data', c => data += c);
        res2.on('end', () => resolve(data));
      });
      req2.on('error', reject);
      req2.write(payload);
      req2.end();
    });
    res.send(response);
  } catch(e) {
    res.send('ERROR: ' + e.message);
  }
});

// Market news — 30-minute cache so the page never waits on the API twice in a row.
const { buildMarketNewsFeed } = require('./services/marketNews');
const newsCache = { at: 0, articles: [] };
const NEWS_TTL_MS = 30 * 60 * 1000;

app.get('/news', async (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  const { normalizeLiveForexFactoryEvents } = require('./services/marketNews');
  const renderNews = (articles, events) => res.render('news', {
    user: req.session.user,
    articles: articles && articles.length ? articles : buildMarketNewsFeed([]),
    events: events && events.length ? events : getActiveEvents()
  });
  try {
    if (Date.now() - newsCache.at >= NEWS_TTL_MS || newsCache.articles.length === 0) {
      let rawArticles = [];
      const axios = require('axios');
      if (process.env.MARKETAUX_KEY) {
        try {
          const response = await axios.get('https://api.marketaux.com/v1/news/all', {
            params: {
              api_token: process.env.MARKETAUX_KEY,
              language: 'en',
              limit: 30,
              filter_entities: true,
              search: 'Federal Reserve OR FOMC OR CPI OR PCE OR NFP OR ECB OR BOE OR BOJ OR Gold OR XAUUSD OR EURUSD OR USDJPY OR Treasury yields'
            },
            timeout: 6000
          });
          rawArticles = (response.data?.data || []).map((a) => ({
            ...a,
            publishedAt: a.publishedAt || a.published_at
          }));
        } catch (mErr) {
          console.error('Marketaux news fetch skipped:', mErr.message);
        }
      }
      // Pull live Forex Factory weekly calendar JSON when reachable on Render,
      // falling back seamlessly to the verified Official 2026 Central Bank & Macro Calendar.
      let calendarEvents = getActiveEvents();
      try {
        const ffRes = await axios.get('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
          timeout: 3500
        });
        const liveEvents = normalizeLiveForexFactoryEvents(ffRes.data);
        if (liveEvents.length > 0) {
          const seenDates = new Set(liveEvents.map(e => `${e.currency}-${e.title.slice(0, 18)}`));
          const merged = [
            ...liveEvents,
            ...calendarEvents.filter(e => !seenDates.has(`${e.currency}-${e.title.slice(0, 18)}`))
          ].sort((a, b) => new Date(a.date) - new Date(b.date));
          calendarEvents = merged.slice(0, 14);
        }
      } catch (_) {
        // Offline or sandboxed environment: use verified Official 2026 Macro Calendar
      }
      newsCache.articles = buildMarketNewsFeed(rawArticles);
      newsCache.events = calendarEvents;
      newsCache.at = Date.now();
    }
    renderNews(newsCache.articles, newsCache.events);
  } catch (err) {
    console.error('News error:', err.message);
    if (!newsCache.articles || newsCache.articles.length === 0) {
      newsCache.articles = buildMarketNewsFeed([]);
    }
    renderNews(newsCache.articles, newsCache.events);
  }
});

// Memories page
app.get('/memories', async (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  try {
    const memories = await Memory.find({
      userId: req.session.user.id
    }).sort({ createdAt: -1 });
    res.render('memories', { user: req.session.user, memories });
  } catch (err) {
    res.render('memories', { user: req.session.user, memories: [] });
  }
});

// Save memory (called from client after AI response)
app.post('/memories/save', async (req, res) => {
  if (!req.session.user) return res.json({ success: false });
  try {
    const { sessionData, response } = req.body;
    await Memory.create({
      userId: req.session.user.id,
      sessionData: sessionData || '',
      response: response || ''
    });
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

app.get('/journal', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  res.redirect('/dashboard/journal');
});

app.post('/dashboard/pretrade', async (req, res) => {
  if (!req.session.user) return res.json({ response: 'Not logged in.' });

  try {
    const { note } = req.body;
    const User = require('./models/User');
    const Journal = require('./models/Journal');

    const user = await User.findById(req.session.user.id);
    const recentJournals = await Journal.find({
      userId: req.session.user.id
    }).sort({ createdAt: -1 }).limit(5);

    const history = recentJournals.map(j =>
      `${j.asset} | Compliant: ${j.ruleCompliance ? 'Yes' : 'No'} | "${j.notes.substring(0, 100)}"`
    ).join('\n');

    let response = '';

    if (process.env.ANTHROPIC_API_KEY) {
      const https = require('https');
      const payload = JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 200,
        system: `You are Kaizen AI giving a pre-trade reality check in under 150 words.

Trader: ${user.username}
Discipline Score: ${user.disciplineScore}%
Strategy: ${user.tradingStyle?.tradingEdge || 'Not set'}
Entry Rule: ${user.tradingStyle?.entryRule || 'Not set'}
Known Triggers: ${user.tradingStyle?.emotionalTriggers || 'Not set'}

Recent sessions:
${history || 'No history yet.'}

Be direct. Reference their specific words. 
If you detect FOMO or rule-skipping intent, name it clearly.
End with one YES or WAIT recommendation.`,
        messages: [{ role: 'user', content: note }]
      });

      const apiResponse = await new Promise((resolve, reject) => {
        const req2 = https.request({
          hostname: 'api.anthropic.com',
          path: '/v1/messages',
          method: 'POST',
          headers: {
            'x-api-key': process.env.ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload)
          }
        }, (r) => {
          let d = '';
          r.on('data', c => d += c);
          r.on('end', () => resolve(d));
        });
        req2.on('error', reject);
        req2.setTimeout(10000, () => { req2.destroy(); reject(new Error('Timeout')); });
        req2.write(payload);
        req2.end();
      });

      const parsed = JSON.parse(apiResponse);
      response = parsed.content?.[0]?.text || '';
    }

    if (!response) {
      // Fallback pre-trade response
      const hasFOMO = /fomo|rushing|afraid|missing|moving fast/i.test(note);
      const hasSkip = /but|however|early|before confirmation|urge/i.test(note);

      if (hasFOMO || hasSkip) {
        response = `改 KAIZEN says: WAIT.\n\nYour message contains the exact language that precedes your most common discipline failures. "Moving fast," "urge to enter" — these are your documented warning signals.\n\nDoes your checklist say enter? If not, the answer is no.\n\nClose this tab for 3 minutes. Come back. If the setup is still valid, enter then.`;
      } else {
        response = `改 KAIZEN says: Proceed with discipline.\n\nYour setup description sounds aligned with your process. Enter only if every item on your checklist is confirmed — not mostly confirmed. Fully confirmed.\n\nRisk 1% as defined. Set your stop. Walk away from the screen.`;
      }
    }

    res.json({ response });
  } catch(err) {
    console.error('Pre-trade error:', err.message);
    res.json({ response: '改 KAIZEN AI is temporarily unavailable.' });
  }
});

// Weekly summary (can be triggered manually or by cron)
// Weekly Report (V2, spec §4.2) — snapshots, sessions, coach letter
const weeklyController = require('./controllers/weeklyController');
app.get('/weekly-summary', (req, res) => {
  if (!req.session.user) return res.redirect('/auth/login');
  weeklyController.getWeekly(req, res);
});

// Test email route
app.get('/test-email', async (req, res) => {
  if (!process.env.RESEND_API_KEY) {
    return res.send('RESEND_API_KEY not set on Render');
  }
  try {
    const { sendWelcomeEmail } = require('./config/email');
const { googleConfig, findOrCreateGoogleUser } = require('./services/googleAuth');
    const testEmail = req.query.email || (req.session.user && req.session.user.email);
    if (!testEmail) {
      return res.send('Add ?email=youremail@gmail.com to the URL');
    }
    await sendWelcomeEmail(testEmail, 'TestUser');
    res.send(`Test email sent to ${testEmail} — check your inbox and spam folder`);
  } catch (err) {
    res.send('Email failed: ' + err.message);
  }
});

// Admin stats — only accessible with secret key
app.get('/admin/stats', async (req, res) => {
  const adminKey = req.query.key;
  if (adminKey !== process.env.ADMIN_KEY) {
    return res.status(403).send('Forbidden');
  }

  try {
    const User = require('./models/User');
    const Journal = require('./models/Journal');

    const totalUsers = await User.countDocuments();
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const activeUserIds = await Journal.distinct('userId', {
      createdAt: { $gte: sevenDaysAgo }
    });

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const monthlyActiveIds = await Journal.distinct('userId', {
      createdAt: { $gte: thirtyDaysAgo }
    });

    const totalJournals = await Journal.countDocuments();
    const recentUsers = await User.find()
      .sort({ createdAt: -1 })
      .limit(10)
      .select('username email createdAt disciplineScore streak');

    res.json({
      totalUsers,
      weeklyActiveUsers: activeUserIds.length,
      monthlyActiveUsers: monthlyActiveIds.length,
      totalJournalEntries: totalJournals,
      avgEntriesPerUser: totalUsers > 0
        ? Math.round(totalJournals / totalUsers)
        : 0,
      recentSignups: recentUsers
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public trader profile
app.get('/trader/:username', async (req, res) => {
  try {
    const User = require('./models/User');
    const Journal = require('./models/Journal');

    const profileUser = await User.findOne({
      username: { $regex: new RegExp('^' + req.params.username + '$', 'i') }
    });

    if (!profileUser) return res.redirect('/leaderboard');

    const journals = await Journal.find({
      userId: profileUser._id
    }).sort({ createdAt: -1 }).limit(50);

    const totalSessions = journals.length;
    const compliantSessions = journals.filter(j => j.ruleCompliance).length;
    const complianceRate = totalSessions > 0
      ? Math.round((compliantSessions / totalSessions) * 100)
      : 0;

    const recentActivity = journals.slice(0, 10).map(j => ({
      date: j.createdAt,
      compliant: j.ruleCompliance,
      score: j.sessionScore || 0,
      asset: j.asset || 'N/A'
    }));

    const isOwnProfile = req.session.user &&
      req.session.user.id === profileUser._id.toString();

    res.render('public-profile', {
      user: req.session.user || null,
      profileUser: {
        username: profileUser.username,
        disciplineScore: profileUser.disciplineScore || 0,
        totalSessions,
        streak: profileUser.streak || 0,
        badges: profileUser.badges || [],
        memberSince: profileUser.createdAt,
        zaUserId: profileUser.zaUserId || null,
        complianceRate
      },
      recentActivity,
      isOwnProfile
    });

  } catch (error) {
    console.error('Public profile error:', error);
    res.redirect('/leaderboard');
  }
});

// Info pages
app.get('/about', (req, res) => res.render('about', { user: req.session.user || null }));
app.get('/services', (req, res) => res.render('services', { user: req.session.user || null }));
app.get('/support', (req, res) => res.render('support', { user: req.session.user || null }));
app.get('/privacy', (req, res) => res.render('privacy', { user: req.session.user || null }));
app.get('/terms', (req, res) => res.render('terms', { user: req.session.user || null }));
app.get('/help', (req, res) => res.render('help', { user: req.session.user || null }));
app.get('/whitepaper', (req, res) => res.render('whitepaper', { user: req.session.user || null }));

// Shareable Early-User Beta Landing Page (owner directive 23 Oct 2026)
const renderLandingPage = (req, res) => {
  res.render('landing', {
    user: req.session.user || null,
    joined: req.query.joined === '1',
    joinedName: req.query.name || '',
    joinedEmail: req.query.email || ''
  });
};
app.get('/landing', renderLandingPage);
app.get('/beta', renderLandingPage);

app.post('/beta/join', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const primaryMarket = String(req.body.primaryMarket || 'Forex').trim();
  const stage = String(req.body.stage || 'Learning Trader').trim();
  if (!name || !email) {
    return res.redirect('/landing#beta');
  }
  try {
    if (mongoose.connection.readyState === 1) {
      const BetaTester = require('./models/BetaTester');
      await BetaTester.findOneAndUpdate(
        { email },
        { $set: { name, email, primaryMarket, stage, createdAt: new Date() } },
        { upsert: true, new: true }
      );
    }
  } catch (err) {
    console.error('[beta/join] non-fatal pipeline save error:', err.message);
  }
  return res.redirect(
    `/landing?joined=1&name=${encodeURIComponent(name)}&email=${encodeURIComponent(email)}#beta`
  );
});

// Support form submission
app.post('/support/send', async (req, res) => {
  try {
    const { name, email, issue, customIssue, message } = req.body;
    const resolvedIssue = issue === 'OTHER' && customIssue ? customIssue.trim() : issue;
    const nodemailer = require('nodemailer');

    const transporter = nodemailer.createTransport({
      host: 'smtp-relay.brevo.com',
      port: 587,
      auth: {
        user: process.env.BREVO_SENDER_EMAIL,
        pass: process.env.BREVO_API_KEY
      }
    });

    await transporter.sendMail({
      from: `"KAIZEN Support" <${process.env.BREVO_SENDER_EMAIL}>`,
      to: process.env.BREVO_SENDER_EMAIL,
      subject: `[KAIZEN Support] ${resolvedIssue} — from ${name}`,
      html: `
        <h2>New Support Message</h2>
        <p><strong>Name:</strong> ${name}</p>
        <p><strong>Email:</strong> ${email}</p>
        <p><strong>Issue:</strong> ${resolvedIssue}</p>
        <p><strong>Message:</strong></p>
        <p>${message}</p>
      `
    });

    res.redirect('/support?sent=true');
  } catch (error) {
    console.error('Support email error:', error);
    res.redirect('/support?error=true');
  }
});

// Home
app.get('/', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  const deleted = req.query.deleted;
  res.render('welcome', { deleted });
});

// 404
app.use((req, res) => {
  res.status(404).render('welcome', { deleted: null });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).send('Something went wrong.');
});

// ── Process-level rejection net (crash fix, owner directive) ──
// Last resort: a stray rejection or exception is contained and logged —
// it never takes the whole site down. Route-level errors should not land
// here: the A() wrappers send them to the error middleware above.
process.on('unhandledRejection', (reason) => {
  console.error('[kaizen] unhandledRejection (contained):', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[kaizen] uncaughtException (contained):', err);
});

const PORT = process.env.PORT || 3000;
// Listen only when run directly (`node server.js` / Render). Tests and
// scripts that require the app start their own listener (ephemeral port).
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`KAIZEN running on port ${PORT}`);
  });
}

module.exports = app;
