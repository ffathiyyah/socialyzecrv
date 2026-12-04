import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import session from 'express-session';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import {
  store,
  saveStore,
  formatRupiah,
  formatFileSize,
  formatDateId,
  slugify,
  generateReference,
  sanitizeArticleHtml,
  getSafeNextUrl,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  CONSULTATION_STATUSES,
  User,
  OrderItem,
  OrderStatus,
  PaymentStatus,
  ConsultationStatus,
  DeliverableFile,
} from './src/store.js';

declare module 'express-session' {
  interface SessionData {
    userId?: number;
    lastPendingOrderRef?: string;
    flash?: Array<{ type: 'success' | 'error'; text: string }>;
  }
}

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';

// View engine & static assets
app.set('view engine', 'ejs');
app.set('views', path.resolve(process.cwd(), 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.resolve(process.cwd(), 'public')));

const IS_VERCEL = Boolean(process.env.VERCEL);
const sessionSecret = process.env.SESSION_SECRET || 'socialyze-dev-session-secret-2026';
const SESSION_FILE = IS_VERCEL
  ? '/tmp/socialyze-data/sessions.json'
  : path.resolve(process.cwd(), 'data/sessions.json');

class FileSessionStore extends session.Store {
  private sessions = new Map<string, { expires: number; data: session.SessionData }>();

  constructor() {
    super();
    this.loadFromDisk();
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(SESSION_FILE)) {
        const raw = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf-8')) as Record<
          string,
          { expires: number; data: session.SessionData }
        >;
        const now = Date.now();
        for (const [sid, entry] of Object.entries(raw || {})) {
          if (entry && entry.expires > now && entry.data) {
            this.sessions.set(sid, entry);
          }
        }
      }
    } catch {
      this.sessions.clear();
    }
  }

  private persist() {
    try {
      const dir = path.dirname(SESSION_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const obj: Record<string, { expires: number; data: session.SessionData }> = {};
      const now = Date.now();
      for (const [sid, entry] of this.sessions.entries()) {
        if (entry.expires > now) obj[sid] = entry;
      }
      fs.writeFileSync(SESSION_FILE, JSON.stringify(obj), 'utf-8');
    } catch {
      // ignore disk write errors
    }
  }

  get(sid: string, cb: (err?: unknown, session?: session.SessionData | null) => void) {
    const entry = this.sessions.get(sid);
    if (!entry) return cb(null, null);
    if (entry.expires <= Date.now()) {
      this.sessions.delete(sid);
      this.persist();
      return cb(null, null);
    }
    return cb(null, entry.data);
  }

  set(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void) {
    const maxAge = sess.cookie?.maxAge || 7 * 24 * 60 * 60 * 1000;
    this.sessions.set(sid, { expires: Date.now() + Number(maxAge), data: sess });
    this.persist();
    cb?.(null);
  }

  destroy(sid: string, cb?: (err?: unknown) => void) {
    this.sessions.delete(sid);
    this.persist();
    cb?.(null);
  }

  touch(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void) {
    const entry = this.sessions.get(sid);
    if (entry) {
      const maxAge = sess.cookie?.maxAge || 7 * 24 * 60 * 60 * 1000;
      entry.expires = Date.now() + Number(maxAge);
      this.persist();
    }
    cb?.(null);
  }
}

app.use(
  session({
    store: new FileSessionStore(),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    proxy: true,
    cookie: {
      httpOnly: true,
      sameSite: 'auto' as unknown as boolean,
      secure: 'auto',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

app.use((req: Request, _res: Response, next: NextFunction) => {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if ((req.secure || proto.includes('https')) && req.session?.cookie) {
    (req.session.cookie as session.Cookie & { partitioned?: boolean }).partitioned = true;
  }
  next();
});

// File upload config (articles, portfolio & deliverables)
const bundledUploadDirDeliverables = path.resolve(process.cwd(), 'public/uploads/deliverables');
const uploadBaseDir = IS_VERCEL
  ? '/tmp/socialyze-data/uploads'
  : path.resolve(process.cwd(), 'public/uploads');
const uploadDirArticles = path.join(uploadBaseDir, 'articles');
const uploadDirPortfolio = path.join(uploadBaseDir, 'portfolio');
const uploadDirDeliverables = path.join(uploadBaseDir, 'deliverables');
try {
  fs.mkdirSync(uploadDirArticles, { recursive: true });
  fs.mkdirSync(uploadDirPortfolio, { recursive: true });
  fs.mkdirSync(uploadDirDeliverables, { recursive: true });
} catch {
  // ignore read-only fs errors
}
if (IS_VERCEL) {
  app.use('/uploads', express.static(uploadBaseDir));
}

const AUTH_COOKIE_NAME = 'soc_auth';

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || proto.includes('https');
}

function setAuthCookie(req: Request, res: Response, userId: number): void {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = `${userId}.${exp}`;
  const sig = crypto.createHmac('sha256', sessionSecret).update(payload).digest('hex');
  const https = isHttpsRequest(req);
  res.cookie(AUTH_COOKIE_NAME, `${payload}.${sig}`, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function clearAuthCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    path: '/',
  });
}

function readAuthCookie(req: Request): number | null {
  try {
    const raw = parseCookies(req)[AUTH_COOKIE_NAME];
    if (!raw) return null;
    const parts = raw.split('.');
    if (parts.length !== 3) return null;
    const [uidStr, expStr, sig] = parts;
    const uid = Number(uidStr);
    const exp = Number(expStr);
    if (!Number.isInteger(uid) || !Number.isFinite(exp) || exp <= Date.now()) return null;
    const expectedSig = crypto
      .createHmac('sha256', sessionSecret)
      .update(`${uidStr}.${expStr}`)
      .digest('hex');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    return uid;
  } catch {
    return null;
  }
}

function createUploadMiddleware(destDir: string, imagesOnly = true, maxFileSizeMb = 5) {
  return multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, destDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '.bin').toLowerCase() || '.bin';
        cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: maxFileSizeMb * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!imagesOnly) {
        cb(null, true);
        return;
      }
      if (file.mimetype && file.mimetype.startsWith('image/')) {
        cb(null, true);
      } else {
        cb(new Error('File harus berupa gambar (PNG/JPG/WEBP).'));
      }
    },
  });
}

const uploadArticleImage = createUploadMiddleware(uploadDirArticles, true, 5);
const uploadPortfolioImage = createUploadMiddleware(uploadDirPortfolio, true, 5);
const uploadDeliverableFiles = createUploadMiddleware(uploadDirDeliverables, false, 25);

function addFlash(req: Request, type: 'success' | 'error', text: string): void {
  if (!req.session.flash) req.session.flash = [];
  req.session.flash.push({ type, text });
}

// Attach current user, flash messages & helpers to every view
app.use((req: Request, res: Response, next: NextFunction) => {
  let userId = req.session.userId;
  if (!userId) {
    const cookieUserId = readAuthCookie(req);
    if (cookieUserId) {
      userId = cookieUserId;
      req.session.userId = cookieUserId;
    }
  }
  const currentUser = userId
    ? store.users.find((u) => u.id === userId && u.isActive) || null
    : null;

  if (userId && !currentUser) {
    delete req.session.userId;
    clearAuthCookie(req, res);
  }

  res.locals.user = currentUser;
  res.locals.messages = req.session.flash || [];
  req.session.flash = [];
  res.locals.formatRupiah = formatRupiah;
  res.locals.formatFileSize = formatFileSize;
  res.locals.formatDateId = formatDateId;
  res.locals.currentPath = req.path;
  res.locals.ORDER_STATUSES = ORDER_STATUSES;
  res.locals.PAYMENT_STATUSES = PAYMENT_STATUSES;
  res.locals.CONSULTATION_STATUSES = CONSULTATION_STATUSES;
  next();
});

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const currentUser = res.locals.user as User | null;
  if (!currentUser) {
    const nextUrl = encodeURIComponent(req.originalUrl || '/');
    res.redirect(`/login/?next=${nextUrl}`);
    return;
  }
  next();
}

function requireStaff(req: Request, res: Response, next: NextFunction): void {
  const currentUser = res.locals.user as User | null;
  if (!currentUser || !currentUser.isStaff) {
    const nextUrl = encodeURIComponent(req.originalUrl || '/dashboard/');
    res.redirect(`/staff-login/?next=${nextUrl}`);
    return;
  }
  next();
}

// ==========================================
// PUBLIC PAGES
// ==========================================

app.get('/', async (req: Request, res: Response) => {
  const activeServices = store.services
    .filter((s) => s.isActive)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

  const activePackages = store.packages
    .filter((p) => p.isActive)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

  const activePortfolios = store.portfolios
    .filter((p) => p.isActive)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

  const activeFaqs = store.faqs
    .filter((f) => f.isActive)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

  const publishedArticles = store.articles
    .filter((a) => a.status === 'published')
    .sort(
      (a, b) =>
        new Date(b.publishedAt || b.createdAt).getTime() -
        new Date(a.publishedAt || a.createdAt).getTime()
    )
    .slice(0, 3)
    .map((a) => ({
      ...a,
      category: store.categories.find((c) => c.id === a.categoryId) || null,
    }));

  // Server-verified transaction status lookup (never trust browser query param alone)
  let hasPaymentResult =
    req.query.payment_result === '1' ||
    req.query.payment_success === '1' ||
    req.query.payment_cancelled === '1';
  const ref = typeof req.query.ref === 'string' ? req.query.ref.trim() : '';
  let paymentOrder = ref
    ? store.orders.find((o) => o.reference === ref) || null
    : null;

  if (paymentOrder && paymentOrder.paymentStatus !== 'SUCCESS') {
    const verifiedStatus = await verifyMidtransOrderStatus(
      paymentOrder.midtransOrderId || paymentOrder.reference
    );
    if (verifiedStatus && verifiedStatus !== paymentOrder.paymentStatus) {
      paymentOrder.paymentStatus = verifiedStatus;
      if (verifiedStatus === 'SUCCESS') {
        paymentOrder.paidAt = paymentOrder.paidAt || new Date().toISOString();
      }
      saveStore();
    }
  }

  // If user returned to homepage after paying in another tab without query params, check their pending Midtrans order
  if (!hasPaymentResult && req.session.lastPendingOrderRef) {
    const pendingRef = req.session.lastPendingOrderRef;
    const candidate = store.orders.find((o) => o.reference === pendingRef) || null;
    if (candidate) {
      if (candidate.paymentStatus !== 'SUCCESS') {
        const verified = await verifyMidtransOrderStatus(
          candidate.midtransOrderId || candidate.reference
        );
        if (verified === 'SUCCESS') {
          candidate.paymentStatus = 'SUCCESS';
          candidate.paidAt = candidate.paidAt || new Date().toISOString();
          saveStore();
        }
      }
      if (candidate.paymentStatus === 'SUCCESS') {
        hasPaymentResult = true;
        paymentOrder = candidate;
        delete req.session.lastPendingOrderRef;
      }
    } else {
      delete req.session.lastPendingOrderRef;
    }
  } else if (hasPaymentResult && paymentOrder?.paymentStatus === 'SUCCESS') {
    delete req.session.lastPendingOrderRef;
  }

  res.render('index', {
    services: activeServices,
    packages: activePackages,
    portfolios: activePortfolios,
    faqs: activeFaqs,
    aboutContent: store.aboutContent,
    articles: publishedArticles,
    openCheckoutOnLoad: req.query.checkout === '1',
    hasPaymentResult: Boolean(hasPaymentResult && paymentOrder),
    paymentOrder,
  });
});

app.get('/artikel/', (req: Request, res: Response) => {
  const selectedCategorySlug =
    typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const selectedCategory = selectedCategorySlug
    ? store.categories.find((c) => c.slug === selectedCategorySlug) || null
    : null;

  const articles = store.articles
    .filter((a) => a.status === 'published')
    .filter((a) => !selectedCategory || a.categoryId === selectedCategory.id)
    .sort(
      (a, b) =>
        new Date(b.publishedAt || b.createdAt).getTime() -
        new Date(a.publishedAt || a.createdAt).getTime()
    )
    .map((a) => ({
      ...a,
      category: store.categories.find((c) => c.id === a.categoryId) || null,
    }));

  res.render('articles', {
    pageTitle: 'Artikel & Insight — Socialyze',
    articles,
    categories: store.categories,
    selectedCategorySlug,
  });
});

app.get('/artikel/:slug/', (req: Request, res: Response) => {
  const article = store.articles.find(
    (a) => a.slug === req.params.slug && a.status === 'published'
  );
  if (!article) {
    res.status(404).render('not_found', {
      pageTitle: 'Artikel Tidak Ditemukan — Socialyze',
      message: 'Artikel yang Anda cari tidak ditemukan atau belum dipublikasikan.',
      backUrl: '/artikel/',
    });
    return;
  }

  res.render('article_detail', {
    pageTitle: `${article.title} — Socialyze`,
    article: {
      ...article,
      category: store.categories.find((c) => c.id === article.categoryId) || null,
    },
    isPreview: false,
  });
});

// ==========================================
// AUTHENTICATION (CUSTOMER & STAFF)
// ==========================================

app.get('/login/', (req: Request, res: Response) => {
  const currentUser = res.locals.user as User | null;
  const nextUrl = getSafeNextUrl(req.query.next, '');
  const reason = typeof req.query.reason === 'string' ? req.query.reason : '';

  if (currentUser) {
    if (nextUrl) {
      res.redirect(nextUrl);
      return;
    }
    res.redirect(currentUser.isStaff ? '/dashboard/' : '/my-dashboard/');
    return;
  }

  res.render('login', {
    pageTitle: 'Login Pengguna — Socialyze',
    error: '',
    nextUrl,
    reason,
    usernameValue: '',
  });
});

app.post('/login/', (req: Request, res: Response) => {
  const identifier = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const nextUrl = getSafeNextUrl(req.body.next, '');
  const reason = String(req.body.reason || '');

  const user = store.users.find(
    (u) =>
      u.username.toLowerCase() === identifier.toLowerCase() ||
      u.email.toLowerCase() === identifier.toLowerCase()
  );

  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    res.status(401).render('login', {
      pageTitle: 'Login Pengguna — Socialyze',
      error: 'Username/email atau kata sandi salah.',
      nextUrl,
      reason,
      usernameValue: identifier,
    });
    return;
  }

  if (!user.isActive) {
    res.status(403).render('login', {
      pageTitle: 'Login Pengguna — Socialyze',
      error: 'Akun Anda sedang dinonaktifkan oleh admin.',
      nextUrl,
      reason,
      usernameValue: identifier,
    });
    return;
  }

  req.session.userId = user.id;
  setAuthCookie(req, res, user.id);
  req.session.save(() => {
    if (nextUrl) {
      res.redirect(nextUrl);
      return;
    }
    res.redirect(user.isStaff ? '/dashboard/' : '/my-dashboard/');
  });
});

app.get('/register/', (req: Request, res: Response) => {
  const currentUser = res.locals.user as User | null;
  const nextUrl = getSafeNextUrl(req.query.next, '');
  const reason = typeof req.query.reason === 'string' ? req.query.reason : '';

  if (currentUser) {
    res.redirect(nextUrl || '/my-dashboard/');
    return;
  }

  res.render('register', {
    pageTitle: 'Daftar Pengguna Baru — Socialyze',
    errors: {},
    formError: '',
    values: { username: '', email: '', fullName: '', phone: '' },
    nextUrl,
    reason,
  });
});

app.post('/register/', (req: Request, res: Response) => {
  const username = String(req.body.username || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const fullName = String(req.body.fullName || '').trim();
  const phone = String(req.body.phone || '').trim();
  const password1 = String(req.body.password1 || '');
  const password2 = String(req.body.password2 || '');
  const nextUrl = getSafeNextUrl(req.body.next, '');
  const reason = String(req.body.reason || '');

  const errors: Record<string, string> = {};

  if (username.length < 3) {
    errors.username = 'Nama pengguna minimal 3 karakter.';
  } else if (!/^[a-zA-Z0-9_.-]+$/.test(username)) {
    errors.username = 'Nama pengguna hanya boleh huruf, angka, titik, atau underscore.';
  } else if (store.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    errors.username = 'Nama pengguna sudah digunakan.';
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Format email tidak valid.';
  } else if (store.users.some((u) => u.email.toLowerCase() === email)) {
    errors.email = 'Email sudah terdaftar. Silakan login.';
  }

  if (password1.length < 6) {
    errors.password1 = 'Kata sandi minimal 6 karakter.';
  }
  if (password1 !== password2) {
    errors.password2 = 'Konfirmasi kata sandi tidak cocok.';
  }

  if (Object.keys(errors).length > 0) {
    res.status(400).render('register', {
      pageTitle: 'Daftar Pengguna Baru — Socialyze',
      errors,
      formError: 'Periksa kembali data pendaftaran Anda.',
      values: { username, email, fullName, phone },
      nextUrl,
      reason,
    });
    return;
  }

  const parts = fullName.split(/\s+/).filter(Boolean);
  const firstName = parts[0] || username;
  const lastName = parts.slice(1).join(' ');

  const newUser: User = {
    id: store.nextIds.user++,
    username,
    email,
    passwordHash: bcrypt.hashSync(password1, 10),
    firstName,
    lastName,
    phone,
    isStaff: false,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  store.users.push(newUser);
  saveStore();

  req.session.userId = newUser.id;
  setAuthCookie(req, res, newUser.id);
  addFlash(
    req,
    'success',
    nextUrl.includes('checkout=1')
      ? 'Pendaftaran berhasil! Silakan lengkapi detail checkout pesanan Anda.'
      : 'Akun berhasil dibuat. Selamat datang di Socialyze!'
  );

  req.session.save(() => {
    res.redirect(nextUrl || '/my-dashboard/');
  });
});

app.get('/staff-login/', (req: Request, res: Response) => {
  const currentUser = res.locals.user as User | null;
  const nextUrl = getSafeNextUrl(req.query.next, '/dashboard/');
  if (currentUser && currentUser.isStaff) {
    res.redirect(nextUrl);
    return;
  }
  res.render('staff_login', {
    error: '',
    nextUrl,
  });
});

app.post('/staff-login/', (req: Request, res: Response) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const nextUrl = getSafeNextUrl(req.body.next, '/dashboard/');

  const user = store.users.find(
    (u) =>
      u.username.toLowerCase() === username.toLowerCase() ||
      u.email.toLowerCase() === username.toLowerCase()
  );

  if (!user || !user.isStaff || !user.isActive || !bcrypt.compareSync(password, user.passwordHash)) {
    res.status(401).render('staff_login', {
      error: 'Username atau password salah, atau akun bukan admin.',
      nextUrl,
    });
    return;
  }

  req.session.userId = user.id;
  setAuthCookie(req, res, user.id);
  req.session.save(() => {
    res.redirect(nextUrl);
  });
});

app.post('/logout/', (req: Request, res: Response) => {
  delete req.session.userId;
  clearAuthCookie(req, res);
  addFlash(req, 'success', 'Anda telah keluar dari akun.');
  req.session.save(() => {
    res.redirect('/');
  });
});

app.get('/logout/', (req: Request, res: Response) => {
  delete req.session.userId;
  clearAuthCookie(req, res);
  req.session.save(() => {
    res.redirect('/');
  });
});

// ==========================================
// CUSTOMER DASHBOARD
// ==========================================

app.get('/my-dashboard/', requireAuth, async (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  if (currentUser.isStaff) {
    addFlash(
      req,
      'error',
      'Anda sedang login sebagai Admin. Untuk membuka Dashboard Pelanggan (Client Portal), silakan Logout terlebih dahulu lalu login menggunakan akun pelanggan.'
    );
    res.redirect('/dashboard/');
    return;
  }

  const orders = store.orders
    .filter(
      (o) =>
        o.userId === currentUser.id ||
        o.email.toLowerCase() === currentUser.email.toLowerCase()
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  // Auto-sync recent pending Midtrans orders for this user (fast & non-blocking on failure)
  try {
    const pendingToCheck = orders.filter((o) => o.paymentStatus === 'PENDING').slice(0, 5);
    if (pendingToCheck.length > 0) {
      let updatedAnyOrder = false;
      await Promise.all(
        pendingToCheck.map(async (ord) => {
          const verified = await verifyMidtransOrderStatus(ord.midtransOrderId || ord.reference);
          if (verified && verified !== ord.paymentStatus) {
            ord.paymentStatus = verified;
            if (verified === 'SUCCESS') {
              ord.paidAt = ord.paidAt || new Date().toISOString();
            }
            updatedAnyOrder = true;
          }
        })
      );
      if (updatedAnyOrder) {
        saveStore();
      }
    }
  } catch (err) {
    console.warn('Gagal menyinkronkan status pesanan di dashboard pengguna:', err);
  }

  const orderIds = new Set(orders.map((o) => o.id));
  const deliverables = store.deliverables
    .filter(
      (d) =>
        orderIds.has(d.orderId) ||
        d.userId === currentUser.id ||
        d.customerEmail.toLowerCase() === currentUser.email.toLowerCase()
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const deliverablesByOrder: Record<number, typeof deliverables> = {};
  for (const d of deliverables) {
    if (!deliverablesByOrder[d.orderId]) deliverablesByOrder[d.orderId] = [];
    deliverablesByOrder[d.orderId].push(d);
  }

  const totalOrdersCount = orders.length;
  const completedCount = orders.filter((o) => o.status === 'Selesai').length;
  const inProgressCount = orders.filter(
    (o) => o.status !== 'Selesai' && o.status !== 'Dibatalkan'
  ).length;

  res.render('user_dashboard', {
    pageTitle: 'Client Portal — Socialyze',
    orders,
    deliverables,
    deliverablesByOrder,
    totalOrdersCount,
    inProgressCount,
    completedCount,
    totalDeliverablesCount: deliverables.reduce((sum, d) => sum + d.files.length, 0),
  });
});

// Protected download route for service deliverables (only owner or admin)
app.get('/deliverables/download/:deliverableId/:fileId/', requireAuth, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const deliverableId = Number(req.params.deliverableId);
  const fileId = String(req.params.fileId || '');

  const deliverable = store.deliverables.find((d) => d.id === deliverableId);
  if (!deliverable) {
    res.status(404).render('not_found', {
      pageTitle: 'File Tidak Ditemukan — Socialyze',
      message: 'Hasil pekerjaan tidak ditemukan.',
      backUrl: '/my-dashboard/',
    });
    return;
  }

  const order = store.orders.find((o) => o.id === deliverable.orderId);
  const isOwner =
    currentUser.isStaff ||
    deliverable.userId === currentUser.id ||
    deliverable.customerEmail.toLowerCase() === currentUser.email.toLowerCase() ||
    (order &&
      (order.userId === currentUser.id ||
        order.email.toLowerCase() === currentUser.email.toLowerCase()));

  if (!isOwner) {
    res.status(403).render('not_found', {
      pageTitle: 'Akses Ditolak — Socialyze',
      message: 'Anda tidak memiliki izin untuk mengunduh file ini.',
      backUrl: '/my-dashboard/',
    });
    return;
  }

  const file = deliverable.files.find((f) => f.id === fileId);
  if (!file) {
    res.status(404).render('not_found', {
      pageTitle: 'File Tidak Ditemukan — Socialyze',
      message: 'File hasil pekerjaan tidak ditemukan.',
      backUrl: '/my-dashboard/',
    });
    return;
  }

  const safeFilename = path.basename(file.filename);
  const candidateTmp = path.join(uploadDirDeliverables, safeFilename);
  const candidateBundled = path.join(bundledUploadDirDeliverables, safeFilename);
  const fullPath = fs.existsSync(candidateTmp) ? candidateTmp : candidateBundled;
  if (!fs.existsSync(fullPath)) {
    res.status(404).render('not_found', {
      pageTitle: 'File Tidak Tersedia — Socialyze',
      message: 'File fisik tidak ditemukan di server.',
      backUrl: '/my-dashboard/',
    });
    return;
  }

  res.download(fullPath, file.originalName);
});

app.post('/my-dashboard/', requireAuth, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  if (currentUser.isStaff) {
    res.redirect('/dashboard/');
    return;
  }

  const firstName = String(req.body.firstName || '').trim();
  const lastName = String(req.body.lastName || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const phone = String(req.body.phone || '').trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    addFlash(req, 'error', 'Format email tidak valid.');
    res.redirect('/my-dashboard/');
    return;
  }

  const duplicateEmail = store.users.some(
    (u) => u.id !== currentUser.id && u.email.toLowerCase() === email
  );
  if (duplicateEmail) {
    addFlash(req, 'error', 'Email sudah digunakan oleh akun lain.');
    res.redirect('/my-dashboard/');
    return;
  }

  currentUser.firstName = firstName;
  currentUser.lastName = lastName;
  currentUser.email = email;
  currentUser.phone = phone;
  saveStore();

  addFlash(req, 'success', 'Profil berhasil diperbarui.');
  res.redirect('/my-dashboard/');
});

// ==========================================
// CHECKOUT & PAYMENT FLOW (REVISIONS 1 & 2)
// ==========================================

app.post('/api/orders/', async (req: Request, res: Response) => {
  const currentUser = res.locals.user as User | null;
  if (!currentUser) {
    res.status(401).json({
      error: 'Silakan login atau daftar pengguna baru terlebih dahulu sebelum melakukan checkout.',
      requireAuth: true,
      loginUrl: '/login/?next=%2F%3Fcheckout%3D1&reason=checkout',
      registerUrl: '/register/?next=%2F%3Fcheckout%3D1&reason=checkout',
    });
    return;
  }

  const data = req.body || {};
  const name = String(data.name || '').trim();
  const email = String(data.email || '').trim().toLowerCase();
  const phone = String(data.phone || '').trim();
  const notes = String(data.notes || '').trim();
  const payment = String(data.payment || '').trim();
  const items = Array.isArray(data.items) ? data.items : [];

  if (!name || !email || !phone || !payment || items.length === 0) {
    res.status(400).json({
      error: 'Lengkapi nama, email, nomor WhatsApp, metode pembayaran, dan paket.',
    });
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Format email tidak valid.' });
    return;
  }

  const paymentOptions: Record<string, string> = {
    'QRIS (demo)': 'QRIS',
    'Virtual Account (demo)': 'VIRTUAL_ACCOUNT',
    'Transfer bank manual (demo)': 'BANK_TRANSFER',
  };

  if (!paymentOptions[payment]) {
    res.status(400).json({ error: 'Silakan pilih metode pembayaran yang tersedia.' });
    return;
  }

  const cleanedItems: Array<{ name: string; price: number }> = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      res.status(400).json({ error: 'Data paket tidak valid.' });
      return;
    }
    const pkg = store.packages.find(
      (p) => p.isActive && (p.name === item.name || String(p.id) === String(item.id))
    );
    if (!pkg) {
      res.status(400).json({ error: `Paket "${String(item.name || '')}" tidak ditemukan atau tidak aktif.` });
      return;
    }
    cleanedItems.push({ name: pkg.name, price: pkg.price });
  }

  const total = cleanedItems.reduce((sum, item) => sum + item.price, 0);
  const reference = generateReference('SOC');

  const newOrder: OrderItem = {
    id: store.nextIds.order++,
    reference,
    customerToken: crypto.randomUUID(),
    userId: currentUser.id,
    name: name.slice(0, 120),
    email,
    phone: phone.slice(0, 40),
    notes,
    paymentMethod: paymentOptions[payment],
    paymentLabel: payment,
    paymentStatus: 'PENDING' as PaymentStatus,
    paidAt: null,
    midtransOrderId: reference,
    items: cleanedItems,
    total,
    status: 'Menunggu Konfirmasi' as OrderStatus,
    createdAt: new Date().toISOString(),
  };

  store.orders.unshift(newOrder);
  saveStore();

  const origin = `${req.protocol}://${req.get('host')}`;
  const snapUrl = await createMidtransSnapUrl(newOrder, origin, reference);
  if (snapUrl) {
    newOrder.snapRedirectUrl = snapUrl;
    saveStore();
  }

  req.session.lastPendingOrderRef = newOrder.reference;
  req.session.save(() => {
    res.status(201).json({
      id: newOrder.reference,
      reference: newOrder.reference,
      name: newOrder.name,
      status: newOrder.status,
      payment_status: newOrder.paymentStatus,
      redirect_url: `/payment/${encodeURIComponent(newOrder.reference)}/`,
    });
  });
});

async function createMidtransSnapUrl(
  order: OrderItem,
  origin: string,
  midtransOrderId: string
): Promise<string | null> {
  const midtransKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  if (!midtransKey) return null;
  const isProd = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
  try {
    const snapEndpoint = isProd
      ? 'https://app.midtrans.com/snap/v1/transactions'
      : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
    const authHeader = 'Basic ' + Buffer.from(`${midtransKey}:`).toString('base64');
    const enabledMap: Record<string, string[]> = {
      QRIS: ['other_qris'],
      VIRTUAL_ACCOUNT: ['bank_transfer'],
      BANK_TRANSFER: ['bank_transfer'],
    };
    const snapRes = await fetch(snapEndpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify({
        transaction_details: {
          order_id: midtransOrderId,
          gross_amount: Math.round(order.total),
        },
        callbacks: {
          finish: `${origin}/payment/finish/`,
          unfinish: `${origin}/payment/finish/`,
          error: `${origin}/payment/finish/`,
        },
        item_details: order.items.map((it, idx) => ({
          id: String(idx + 1),
          price: Math.round(it.price),
          quantity: 1,
          name: it.name.slice(0, 50),
        })),
        customer_details: {
          first_name: order.name.slice(0, 50),
          email: order.email,
          phone: order.phone,
        },
        enabled_payments: enabledMap[order.paymentMethod] || ['other_qris', 'bank_transfer'],
      }),
    });
    const snapData = (await snapRes.json().catch(() => ({}))) as { redirect_url?: string };
    if (snapRes.ok && snapData.redirect_url) {
      return snapData.redirect_url;
    }
  } catch (err) {
    console.warn('Midtrans Snap fallback to built-in payment page:', err);
  }
  return null;
}

// Helper: verify Midtrans transaction status via Midtrans Core Status API when configured
async function verifyMidtransOrderStatus(orderRef: string): Promise<PaymentStatus | null> {
  const midtransKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  if (!midtransKey) return null;
  const isProd = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
  const apiUrl = isProd
    ? `https://api.midtrans.com/v2/${encodeURIComponent(orderRef)}/status`
    : `https://api.sandbox.midtrans.com/v2/${encodeURIComponent(orderRef)}/status`;
  try {
    const resp = await fetch(apiUrl, {
      signal: AbortSignal.timeout(3500),
      headers: {
        Accept: 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${midtransKey}:`).toString('base64'),
      },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { transaction_status?: string };
    const tx = String(data.transaction_status || '').toLowerCase();
    if (tx === 'settlement' || tx === 'capture') return 'SUCCESS';
    if (tx === 'pending') return 'PENDING';
    if (tx === 'cancel' || tx === 'expire') return 'CANCELLED';
    if (tx === 'deny') return 'FAILED';
  } catch (err) {
    console.warn('Gagal memverifikasi status Midtrans:', err);
  }
  return null;
}

// Midtrans return callback: ALWAYS checks server-verified status, never trusts browser query status
app.get('/payment/finish/', async (req: Request, res: Response) => {
  const rawOrderId = req.query.order_id;
  const orderId = (Array.isArray(rawOrderId) ? String(rawOrderId[0] || '') : typeof rawOrderId === 'string' ? rawOrderId : '').trim();
  const order = store.orders.find((o) => o.reference === orderId || o.midtransOrderId === orderId);

  if (order) {
    const verifiedStatus = await verifyMidtransOrderStatus(order.midtransOrderId || order.reference);
    if (verifiedStatus && order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = verifiedStatus;
      if (verifiedStatus === 'SUCCESS') {
        order.paidAt = order.paidAt || new Date().toISOString();
      }
      saveStore();
    }
    res.redirect(`/?payment_result=1&ref=${encodeURIComponent(order.reference)}`);
    return;
  }
  res.redirect('/');
});

// Midtrans Webhook Notification (SHA-512 signature verified)
app.post('/api/midtrans/notification/', (req: Request, res: Response) => {
  const data = req.body || {};
  const orderId = String(data.order_id || '');
  const statusCode = String(data.status_code || '');
  const grossAmount = String(data.gross_amount || '');
  const signatureKey = String(data.signature_key || '');
  const txStatus = String(data.transaction_status || '').toLowerCase();
  const midtransKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();

  if (!orderId || !statusCode || !grossAmount || !signatureKey || !txStatus) {
    res.status(400).json({ error: 'Notifikasi tidak lengkap.' });
    return;
  }

  if (midtransKey) {
    const expected = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${midtransKey}`)
      .digest('hex');
    if (expected !== signatureKey) {
      res.status(403).json({ error: 'Signature tidak valid.' });
      return;
    }
  }

  const order = store.orders.find((o) => o.reference === orderId || o.midtransOrderId === orderId);
  if (!order) {
    res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    return;
  }

  if (Math.round(Number(grossAmount)) !== Math.round(order.total)) {
    res.status(400).json({ error: 'Nominal pembayaran tidak sesuai.' });
    return;
  }

  if (txStatus === 'settlement' || txStatus === 'capture') {
    if (order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = 'SUCCESS';
      order.paidAt = new Date().toISOString();
      saveStore();
    }
  } else if (txStatus === 'pending') {
    if (order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = 'PENDING';
      saveStore();
    }
  } else if (txStatus === 'cancel' || txStatus === 'expire' || txStatus === 'deny') {
    if (order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = txStatus === 'deny' ? 'FAILED' : 'CANCELLED';
      saveStore();
    }
  }

  res.json({ message: 'Notifikasi berhasil diproses.' });
});

app.get('/api/orders/:reference/status/', requireAuth, async (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const order = store.orders.find((o) => o.reference === req.params.reference);

  if (
    !order ||
    (!currentUser.isStaff &&
      order.userId !== currentUser.id &&
      order.email.toLowerCase() !== currentUser.email.toLowerCase())
  ) {
    res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    return;
  }

  if (order.paymentStatus !== 'SUCCESS') {
    const verifiedStatus = await verifyMidtransOrderStatus(order.midtransOrderId || order.reference);
    if (verifiedStatus && verifiedStatus !== order.paymentStatus) {
      order.paymentStatus = verifiedStatus;
      if (verifiedStatus === 'SUCCESS') {
        order.paidAt = order.paidAt || new Date().toISOString();
      }
      saveStore();
    }
  }

  res.json({
    reference: order.reference,
    paymentStatus: order.paymentStatus,
    status: order.status,
    redirectUrl: `/?payment_result=1&ref=${encodeURIComponent(order.reference)}`,
  });
});

app.get('/payment/:reference/', requireAuth, async (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const order = store.orders.find((o) => o.reference === req.params.reference);

  if (!order || (!currentUser.isStaff && order.userId !== currentUser.id && order.email.toLowerCase() !== currentUser.email.toLowerCase())) {
    res.status(404).render('not_found', {
      pageTitle: 'Pesanan Tidak Ditemukan — Socialyze',
      message: 'Pesanan yang ingin dibayar tidak ditemukan.',
      backUrl: '/',
    });
    return;
  }

  const verifiedStatus = await verifyMidtransOrderStatus(order.midtransOrderId || order.reference);
  if (verifiedStatus === 'SUCCESS') {
    order.paymentStatus = 'SUCCESS';
    order.paidAt = order.paidAt || new Date().toISOString();
    saveStore();
  }

  if (order.paymentStatus === 'SUCCESS') {
    res.redirect(`/?payment_result=1&ref=${encodeURIComponent(order.reference)}`);
    return;
  }

  if ((process.env.MIDTRANS_SERVER_KEY || '').trim() && !order.snapRedirectUrl) {
    const origin = `${req.protocol}://${req.get('host')}`;
    const midId = order.midtransOrderId || order.reference;
    const snapUrl = await createMidtransSnapUrl(order, origin, midId);
    if (snapUrl) {
      order.midtransOrderId = midId;
      order.snapRedirectUrl = snapUrl;
      saveStore();
    }
  }

  req.session.lastPendingOrderRef = order.reference;
  req.session.save(() => {
    res.render('payment', {
      pageTitle: `Pembayaran ${order.reference} — Socialyze`,
      order,
      hasMidtrans: Boolean((process.env.MIDTRANS_SERVER_KEY || '').trim() && order.snapRedirectUrl),
    });
  });
});

app.post('/payment/:reference/confirm/', requireAuth, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const order = store.orders.find((o) => o.reference === req.params.reference);

  if (!order || (!currentUser.isStaff && order.userId !== currentUser.id && order.email.toLowerCase() !== currentUser.email.toLowerCase())) {
    res.status(404).redirect('/');
    return;
  }

  order.paymentStatus = 'SUCCESS';
  order.paidAt = new Date().toISOString();
  saveStore();

  res.redirect(`/?payment_result=1&ref=${encodeURIComponent(order.reference)}`);
});

app.post('/payment/:reference/pending/', requireAuth, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const order = store.orders.find((o) => o.reference === req.params.reference);

  if (order && (currentUser.isStaff || order.userId === currentUser.id)) {
    if (order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = 'PENDING';
      saveStore();
    }
    res.redirect(`/?payment_result=1&ref=${encodeURIComponent(order.reference)}`);
    return;
  }
  res.redirect('/');
});

app.post('/payment/:reference/cancel/', requireAuth, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const order = store.orders.find((o) => o.reference === req.params.reference);

  if (order && (currentUser.isStaff || order.userId === currentUser.id)) {
    if (order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = 'CANCELLED';
      saveStore();
    }
    res.redirect(`/?payment_result=1&ref=${encodeURIComponent(order.reference)}`);
    return;
  }
  res.redirect('/');
});

app.post('/payment/:reference/retry/', requireAuth, async (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const order = store.orders.find((o) => o.reference === req.params.reference);

  if (order && (currentUser.isStaff || order.userId === currentUser.id || order.email.toLowerCase() === currentUser.email.toLowerCase())) {
    if (order.paymentStatus !== 'SUCCESS') {
      order.paymentStatus = 'PENDING';
      if ((process.env.MIDTRANS_SERVER_KEY || '').trim()) {
        const origin = `${req.protocol}://${req.get('host')}`;
        const retryId = `${order.reference}-R${Date.now().toString().slice(-4)}`;
        const snapUrl = await createMidtransSnapUrl(order, origin, retryId);
        if (snapUrl) {
          order.midtransOrderId = retryId;
          order.snapRedirectUrl = snapUrl;
        }
      }
      saveStore();
    }
    res.redirect(`/payment/${encodeURIComponent(order.reference)}/`);
    return;
  }
  res.redirect('/');
});

app.post('/api/consultations/', (req: Request, res: Response) => {
  const data = req.body || {};
  const name = String(data.name || '').trim();
  const email = String(data.email || '').trim();
  const service = String(data.service || '').trim();
  const budget = String(data.budget || '').trim();
  const brief = String(data.brief || '').trim();

  if (!name || !email || !service || !budget || !brief) {
    res.status(400).json({ error: 'Semua data konsultasi wajib diisi.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Format email tidak valid.' });
    return;
  }
  if (brief.length < 10) {
    res.status(400).json({ error: 'Brief minimal 10 karakter.' });
    return;
  }

  const consultation = {
    id: store.nextIds.consultation++,
    reference: generateReference('CON'),
    name: name.slice(0, 120),
    email,
    service: service.slice(0, 120),
    budget: budget.slice(0, 100),
    brief,
    status: 'Menunggu ditinjau' as ConsultationStatus,
    createdAt: new Date().toISOString(),
  };

  store.consultations.unshift(consultation);
  saveStore();

  res.status(201).json({
    id: consultation.reference,
    name: consultation.name,
    status: consultation.status,
  });
});

// ==========================================
// ADMIN DASHBOARD — COMPLETE MANAGEMENT
// ==========================================

app.get('/dashboard/', requireStaff, (_req: Request, res: Response) => {
  const orders = [...store.orders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const consultations = [...store.consultations].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const totalRevenue = orders
    .filter((o) => o.paymentStatus !== 'CANCELLED' && o.paymentStatus !== 'FAILED')
    .reduce((sum, o) => sum + o.total, 0);

  const paidRevenue = orders
    .filter((o) => o.paymentStatus === 'SUCCESS')
    .reduce((sum, o) => sum + o.total, 0);

  res.render('admin', {
    orders,
    consultations,
    totalOrders: orders.length,
    revenueDisplay: formatRupiah(totalRevenue),
    paidRevenueDisplay: formatRupiah(paidRevenue),
    pendingOrders: orders.filter(
      (o) => o.status === 'Menunggu Konfirmasi' || o.status === 'Menunggu konfirmasi'
    ).length,
    totalConsultations: consultations.length,
    pendingConsultations: consultations.filter((c) => c.status === 'Menunggu ditinjau').length,
    totalServices: store.services.length,
    activeServices: store.services.filter((s) => s.isActive).length,
    totalPackages: store.packages.length,
    totalPortfolios: store.portfolios.length,
    totalFaqs: store.faqs.length,
    activeFaqs: store.faqs.filter((f) => f.isActive).length,
    totalDeliverables: store.deliverables.length,
    totalArticles: store.articles.length,
    publishedArticles: store.articles.filter((a) => a.status === 'published').length,
    totalUsers: store.users.length,
  });
});

// Admin Order Management
app.post('/dashboard/orders/:id/status/', requireStaff, (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const order = store.orders.find((o) => o.id === id);
  if (!order) {
    addFlash(req, 'error', 'Pesanan tidak ditemukan.');
    res.redirect('/dashboard/#orders');
    return;
  }

  const status = String(req.body.status || '') as OrderStatus;
  const paymentStatus = String(req.body.paymentStatus || '') as PaymentStatus;

  if (ORDER_STATUSES.includes(status)) {
    order.status = status;
  }
  if (PAYMENT_STATUSES.includes(paymentStatus)) {
    order.paymentStatus = paymentStatus;
    if (paymentStatus === 'SUCCESS' && !order.paidAt) {
      order.paidAt = new Date().toISOString();
    }
  }
  saveStore();
  addFlash(req, 'success', `Status pesanan ${order.reference} berhasil diperbarui.`);
  res.redirect('/dashboard/#orders');
});

app.post('/dashboard/orders/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const idx = store.orders.findIndex((o) => o.id === id);
  if (idx !== -1) {
    const ref = store.orders[idx].reference;
    store.orders.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Pesanan ${ref} berhasil dihapus.`);
  }
  res.redirect('/dashboard/#orders');
});

// Admin Consultation Management
app.post('/dashboard/consultations/:id/status/', requireStaff, (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const consultation = store.consultations.find((c) => c.id === id);
  if (!consultation) {
    addFlash(req, 'error', 'Data konsultasi tidak ditemukan.');
    res.redirect('/dashboard/#consultations');
    return;
  }

  const status = String(req.body.status || '') as ConsultationStatus;
  if (CONSULTATION_STATUSES.includes(status)) {
    consultation.status = status;
    saveStore();
    addFlash(req, 'success', `Status konsultasi ${consultation.reference} diperbarui.`);
  } else {
    addFlash(req, 'error', 'Status konsultasi tidak valid.');
  }
  res.redirect('/dashboard/#consultations');
});

app.post('/dashboard/consultations/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const idx = store.consultations.findIndex((c) => c.id === id);
  if (idx !== -1) {
    const ref = store.consultations[idx].reference;
    store.consultations.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Konsultasi ${ref} berhasil dihapus.`);
  }
  res.redirect('/dashboard/#consultations');
});

// ==========================================
// ADMIN SERVICES CRUD
// ==========================================

app.get('/dashboard/services/', requireStaff, (_req: Request, res: Response) => {
  const services = [...store.services].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.id - b.id
  );
  res.render('admin_services', {
    services,
    totalServices: services.length,
  });
});

app.get('/dashboard/services/add/', requireStaff, (_req: Request, res: Response) => {
  res.render('admin_service_form', {
    pageTitle: 'Tambah Layanan Baru',
    buttonText: 'Simpan Layanan',
    service: {
      name: '',
      categoryLabel: '',
      icon: '✳',
      description: '',
      isActive: true,
      displayOrder: store.services.length + 1,
    },
    actionUrl: '/dashboard/services/add/',
  });
});

app.post('/dashboard/services/add/', requireStaff, (req: Request, res: Response) => {
  const name = String(req.body.name || '').trim();
  const categoryLabel = String(req.body.categoryLabel || '').trim();
  const icon = String(req.body.icon || '✳').trim() || '✳';
  const description = String(req.body.description || '').trim();
  const isActive = req.body.isActive === 'on' || req.body.isActive === 'true';
  const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

  if (!name || !categoryLabel || !description) {
    addFlash(req, 'error', 'Nama, kategori, dan deskripsi layanan wajib diisi.');
    res.redirect('/dashboard/services/add/');
    return;
  }

  const now = new Date().toISOString();
  store.services.push({
    id: store.nextIds.service++,
    name,
    categoryLabel,
    icon,
    description,
    isActive,
    displayOrder,
    createdAt: now,
    updatedAt: now,
  });
  saveStore();
  addFlash(req, 'success', `Layanan "${name}" berhasil ditambahkan.`);
  res.redirect('/dashboard/services/');
});

app.get('/dashboard/services/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const service = store.services.find((s) => s.id === Number(req.params.id));
  if (!service) {
    addFlash(req, 'error', 'Layanan tidak ditemukan.');
    res.redirect('/dashboard/services/');
    return;
  }
  res.render('admin_service_form', {
    pageTitle: 'Edit Layanan',
    buttonText: 'Simpan Perubahan',
    service,
    actionUrl: `/dashboard/services/${service.id}/edit/`,
  });
});

app.post('/dashboard/services/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const service = store.services.find((s) => s.id === Number(req.params.id));
  if (!service) {
    addFlash(req, 'error', 'Layanan tidak ditemukan.');
    res.redirect('/dashboard/services/');
    return;
  }

  const name = String(req.body.name || '').trim();
  const categoryLabel = String(req.body.categoryLabel || '').trim();
  const icon = String(req.body.icon || '✳').trim() || '✳';
  const description = String(req.body.description || '').trim();
  const isActive = req.body.isActive === 'on' || req.body.isActive === 'true';
  const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

  if (!name || !categoryLabel || !description) {
    addFlash(req, 'error', 'Nama, kategori, dan deskripsi layanan wajib diisi.');
    res.redirect(`/dashboard/services/${service.id}/edit/`);
    return;
  }

  service.name = name;
  service.categoryLabel = categoryLabel;
  service.icon = icon;
  service.description = description;
  service.isActive = isActive;
  service.displayOrder = displayOrder;
  service.updatedAt = new Date().toISOString();
  saveStore();

  addFlash(req, 'success', `Layanan "${service.name}" berhasil diperbarui.`);
  res.redirect('/dashboard/services/');
});

app.post('/dashboard/services/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const idx = store.services.findIndex((s) => s.id === Number(req.params.id));
  if (idx !== -1) {
    const name = store.services[idx].name;
    store.services.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Layanan "${name}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/services/');
});

// ==========================================
// ADMIN PACKAGES CRUD
// ==========================================

app.get('/dashboard/packages/', requireStaff, (_req: Request, res: Response) => {
  const packages = [...store.packages].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.id - b.id
  );
  res.render('admin_packages', {
    packages,
    totalPackages: packages.length,
  });
});

app.get('/dashboard/packages/add/', requireStaff, (_req: Request, res: Response) => {
  res.render('admin_package_form', {
    pageTitle: 'Tambah Paket Baru',
    buttonText: 'Simpan Paket',
    pkg: {
      name: '',
      badgeLabel: '',
      symbol: '✳',
      description: '',
      price: 1000000,
      period: '/ bulan',
      mainFeatures: [],
      detailHeading: 'DETAIL PAKET & REVISI',
      detailFeatures: [],
      detailNote: '',
      isPopular: false,
      isActive: true,
      displayOrder: store.packages.length + 1,
    },
    actionUrl: '/dashboard/packages/add/',
  });
});

app.post('/dashboard/packages/add/', requireStaff, (req: Request, res: Response) => {
  const name = String(req.body.name || '').trim();
  const badgeLabel = String(req.body.badgeLabel || '').trim().toUpperCase();
  const symbol = String(req.body.symbol || '✳').trim() || '✳';
  const description = String(req.body.description || '').trim();
  const price = Math.max(0, Number(req.body.price || 0));
  const period = String(req.body.period || '/ bulan').trim();
  const mainFeatures = String(req.body.mainFeatures || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const detailHeading = String(req.body.detailHeading || 'DETAIL PAKET & REVISI').trim();
  const detailFeatures = String(req.body.detailFeatures || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const detailNote = String(req.body.detailNote || '').trim();
  const isPopular = req.body.isPopular === 'on';
  const isActive = req.body.isActive === 'on';
  const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

  if (!name || !badgeLabel || !description || price <= 0) {
    addFlash(req, 'error', 'Nama, label badge, deskripsi, dan harga paket wajib diisi.');
    res.redirect('/dashboard/packages/add/');
    return;
  }

  const now = new Date().toISOString();
  store.packages.push({
    id: store.nextIds.package++,
    name,
    badgeLabel,
    symbol,
    description,
    price,
    period,
    mainFeatures,
    detailHeading,
    detailFeatures,
    detailNote,
    isPopular,
    isActive,
    displayOrder,
    createdAt: now,
    updatedAt: now,
  });
  saveStore();
  addFlash(req, 'success', `Paket "${name}" berhasil ditambahkan.`);
  res.redirect('/dashboard/packages/');
});

app.get('/dashboard/packages/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const pkg = store.packages.find((p) => p.id === Number(req.params.id));
  if (!pkg) {
    addFlash(req, 'error', 'Paket tidak ditemukan.');
    res.redirect('/dashboard/packages/');
    return;
  }
  res.render('admin_package_form', {
    pageTitle: 'Edit Paket Layanan',
    buttonText: 'Simpan Perubahan',
    pkg,
    actionUrl: `/dashboard/packages/${pkg.id}/edit/`,
  });
});

app.post('/dashboard/packages/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const pkg = store.packages.find((p) => p.id === Number(req.params.id));
  if (!pkg) {
    addFlash(req, 'error', 'Paket tidak ditemukan.');
    res.redirect('/dashboard/packages/');
    return;
  }

  const name = String(req.body.name || '').trim();
  const badgeLabel = String(req.body.badgeLabel || '').trim().toUpperCase();
  const symbol = String(req.body.symbol || '✳').trim() || '✳';
  const description = String(req.body.description || '').trim();
  const price = Math.max(0, Number(req.body.price || 0));
  const period = String(req.body.period || '/ bulan').trim();
  const mainFeatures = String(req.body.mainFeatures || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const detailHeading = String(req.body.detailHeading || 'DETAIL PAKET & REVISI').trim();
  const detailFeatures = String(req.body.detailFeatures || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const detailNote = String(req.body.detailNote || '').trim();
  const isPopular = req.body.isPopular === 'on';
  const isActive = req.body.isActive === 'on';
  const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

  if (!name || !badgeLabel || !description || price <= 0) {
    addFlash(req, 'error', 'Nama, label badge, deskripsi, dan harga paket wajib diisi.');
    res.redirect(`/dashboard/packages/${pkg.id}/edit/`);
    return;
  }

  pkg.name = name;
  pkg.badgeLabel = badgeLabel;
  pkg.symbol = symbol;
  pkg.description = description;
  pkg.price = price;
  pkg.period = period;
  pkg.mainFeatures = mainFeatures;
  pkg.detailHeading = detailHeading;
  pkg.detailFeatures = detailFeatures;
  pkg.detailNote = detailNote;
  pkg.isPopular = isPopular;
  pkg.isActive = isActive;
  pkg.displayOrder = displayOrder;
  pkg.updatedAt = new Date().toISOString();
  saveStore();

  addFlash(req, 'success', `Paket "${pkg.name}" berhasil diperbarui.`);
  res.redirect('/dashboard/packages/');
});

app.post('/dashboard/packages/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const idx = store.packages.findIndex((p) => p.id === Number(req.params.id));
  if (idx !== -1) {
    const name = store.packages[idx].name;
    store.packages.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Paket "${name}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/packages/');
});

// ==========================================
// ADMIN PORTFOLIO CRUD
// ==========================================

app.get('/dashboard/portfolio/', requireStaff, (_req: Request, res: Response) => {
  const portfolios = [...store.portfolios].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.id - b.id
  );
  res.render('admin_portfolio', {
    portfolios,
    totalPortfolios: portfolios.length,
  });
});

app.get('/dashboard/portfolio/add/', requireStaff, (_req: Request, res: Response) => {
  res.render('admin_portfolio_form', {
    pageTitle: 'Tambah Karya Portofolio',
    buttonText: 'Simpan Portofolio',
    item: {
      title: '',
      category: 'branding',
      categoryLabel: 'BRANDING',
      year: '2026',
      description: '',
      image: '',
      isActive: true,
      displayOrder: store.portfolios.length + 1,
    },
    actionUrl: '/dashboard/portfolio/add/',
  });
});

app.post(
  '/dashboard/portfolio/add/',
  requireStaff,
  uploadPortfolioImage.single('uploadedImage'),
  (req: Request, res: Response) => {
    const title = String(req.body.title || '').trim();
    const category = (['branding', 'social', 'content'].includes(req.body.category)
      ? req.body.category
      : 'branding') as 'branding' | 'social' | 'content';
    const categoryLabelMap = {
      branding: 'BRANDING',
      social: 'SOCIAL MEDIA',
      content: 'CONTENT',
    };
    const categoryLabel =
      String(req.body.categoryLabel || '').trim() || categoryLabelMap[category];
    const year = String(req.body.year || '2026').trim();
    const description = String(req.body.description || '').trim();
    const imageUrl = String(req.body.imageUrl || '').trim();
    const uploadedPath = req.file ? `/uploads/portfolio/${req.file.filename}` : '';
    const image = uploadedPath || imageUrl || '/static/website/images/porto-1.jpg';
    const isActive = req.body.isActive === 'on';
    const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

    if (!title || !description) {
      addFlash(req, 'error', 'Judul dan deskripsi karya wajib diisi.');
      res.redirect('/dashboard/portfolio/add/');
      return;
    }

    store.portfolios.push({
      id: store.nextIds.portfolio++,
      title,
      category,
      categoryLabel: categoryLabel.toUpperCase(),
      year,
      description,
      image,
      placeholderLabel: `${categoryLabel.toUpperCase()}<br>0${store.portfolios.length + 1}`,
      isActive,
      displayOrder,
      createdAt: new Date().toISOString(),
    });
    saveStore();
    addFlash(req, 'success', `Portofolio "${title}" berhasil ditambahkan.`);
    res.redirect('/dashboard/portfolio/');
  }
);

app.get('/dashboard/portfolio/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const item = store.portfolios.find((p) => p.id === Number(req.params.id));
  if (!item) {
    addFlash(req, 'error', 'Karya portofolio tidak ditemukan.');
    res.redirect('/dashboard/portfolio/');
    return;
  }
  res.render('admin_portfolio_form', {
    pageTitle: 'Edit Karya Portofolio',
    buttonText: 'Simpan Perubahan',
    item,
    actionUrl: `/dashboard/portfolio/${item.id}/edit/`,
  });
});

app.post(
  '/dashboard/portfolio/:id/edit/',
  requireStaff,
  uploadPortfolioImage.single('uploadedImage'),
  (req: Request, res: Response) => {
    const item = store.portfolios.find((p) => p.id === Number(req.params.id));
    if (!item) {
      addFlash(req, 'error', 'Karya portofolio tidak ditemukan.');
      res.redirect('/dashboard/portfolio/');
      return;
    }

    const title = String(req.body.title || '').trim();
    const category = (['branding', 'social', 'content'].includes(req.body.category)
      ? req.body.category
      : 'branding') as 'branding' | 'social' | 'content';
    const categoryLabel = String(req.body.categoryLabel || item.categoryLabel).trim();
    const year = String(req.body.year || '2026').trim();
    const description = String(req.body.description || '').trim();
    const imageUrl = String(req.body.imageUrl || '').trim();
    const uploadedPath = req.file ? `/uploads/portfolio/${req.file.filename}` : '';
    const isActive = req.body.isActive === 'on';
    const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

    if (!title || !description) {
      addFlash(req, 'error', 'Judul dan deskripsi karya wajib diisi.');
      res.redirect(`/dashboard/portfolio/${item.id}/edit/`);
      return;
    }

    item.title = title;
    item.category = category;
    item.categoryLabel = categoryLabel.toUpperCase();
    item.year = year;
    item.description = description;
    if (uploadedPath) {
      item.image = uploadedPath;
    } else if (imageUrl) {
      item.image = imageUrl;
    }
    item.isActive = isActive;
    item.displayOrder = displayOrder;
    saveStore();

    addFlash(req, 'success', `Portofolio "${item.title}" berhasil diperbarui.`);
    res.redirect('/dashboard/portfolio/');
  }
);

app.post('/dashboard/portfolio/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const idx = store.portfolios.findIndex((p) => p.id === Number(req.params.id));
  if (idx !== -1) {
    const title = store.portfolios[idx].title;
    store.portfolios.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Portofolio "${title}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/portfolio/');
});

// ==========================================
// ADMIN ARTICLES & CATEGORIES CRUD
// ==========================================

async function fetchExternalMetadata(rawUrl: string) {
  const parsed = new URL(rawUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('URL artikel harus diawali http:// atau https://');
  }
  const resp = await fetch(rawUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8000),
  });
  const ct = resp.headers.get('content-type') || '';
  if (!ct.includes('text/html')) {
    throw new Error('Link bukan halaman artikel HTML.');
  }
  const page = await resp.text();
  const getMeta = (name: string) => {
    const r1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']*)["']`,
      'i'
    );
    const r2 = new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${name}["']`,
      'i'
    );
    return (page.match(r1)?.[1] || page.match(r2)?.[1] || '').trim();
  };
  const titleMatch = page.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = getMeta('og:title') || getMeta('twitter:title') || (titleMatch ? titleMatch[1].trim() : '');
  if (!title) throw new Error('Judul artikel tidak ditemukan dari URL tersebut.');
  const excerpt = getMeta('og:description') || getMeta('description') || title;
  const img = getMeta('og:image') || getMeta('twitter:image');
  return {
    title: title.slice(0, 180),
    excerpt: excerpt.slice(0, 300),
    image: img ? new URL(img, resp.url).toString() : '',
  };
}

app.get('/dashboard/articles/', requireStaff, (_req: Request, res: Response) => {
  const articles = [...store.articles]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((a) => ({
      ...a,
      category: store.categories.find((c) => c.id === a.categoryId) || null,
    }));

  res.render('admin_articles', {
    articles,
    totalArticles: articles.length,
    categories: store.categories,
  });
});

app.post('/dashboard/articles/', requireStaff, async (req: Request, res: Response) => {
  const sourceUrl = String(req.body.source_url || '').trim();
  if (!sourceUrl) {
    addFlash(req, 'error', 'Masukkan link artikel terlebih dahulu.');
    res.redirect('/dashboard/articles/');
    return;
  }

  try {
    const meta = await fetchExternalMetadata(sourceUrl);
    let slug = slugify(meta.title);
    if (store.articles.some((a) => a.slug === slug)) {
      slug = `${slug}-${Date.now()}`;
    }
    const now = new Date().toISOString();
    store.articles.unshift({
      id: store.nextIds.article++,
      title: meta.title,
      slug,
      excerpt: meta.excerpt,
      body: `<p>${meta.excerpt}</p>`,
      image: meta.image,
      uploadedImage: '',
      sourceUrl,
      status: 'published',
      author: 'Eksternal',
      publishedAt: now,
      createdAt: now,
      updatedAt: now,
      categoryId: null,
    });
    saveStore();
    addFlash(req, 'success', 'Artikel eksternal berhasil ditambahkan!');
  } catch (err) {
    addFlash(
      req,
      'error',
      `Gagal mengambil metadata artikel: ${err instanceof Error ? err.message : 'Error tidak diketahui'}`
    );
  }
  res.redirect('/dashboard/articles/');
});

app.get('/dashboard/articles/add/', requireStaff, (_req: Request, res: Response) => {
  res.render('admin_article_form', {
    pageTitle: 'Tambah Artikel Baru',
    buttonText: 'Simpan Artikel',
    isEdit: false,
    categories: store.categories,
    article: {
      title: '',
      excerpt: '',
      body: '',
      uploadedImage: '',
      categoryId: null,
      author: 'Socialyze Team',
      publishedAt: '',
      status: 'published',
    },
    actionUrl: '/dashboard/articles/add/',
  });
});

app.post(
  '/dashboard/articles/add/',
  requireStaff,
  uploadArticleImage.single('uploaded_image'),
  (req: Request, res: Response) => {
    const title = String(req.body.title || '').trim();
    const excerpt = String(req.body.excerpt || '').trim();
    const body = sanitizeArticleHtml(String(req.body.body || ''));
    const categoryId = req.body.category ? Number(req.body.category) : null;
    const author = String(req.body.author || 'Socialyze Team').trim() || 'Socialyze Team';
    const status = req.body.status === 'draft' ? 'draft' : 'published';
    const rawPublishedAt = String(req.body.published_at || '').trim();
    const now = new Date().toISOString();

    if (!title || !excerpt || !body) {
      addFlash(req, 'error', 'Judul, ringkasan, dan isi artikel wajib diisi.');
      res.redirect('/dashboard/articles/add/');
      return;
    }

    let slug = slugify(title);
    let counter = 1;
    while (store.articles.some((a) => a.slug === slug)) {
      counter += 1;
      slug = `${slugify(title)}-${counter}`;
    }

    const uploadedImage = req.file ? `/uploads/articles/${req.file.filename}` : '';
    const publishedAt = rawPublishedAt
      ? new Date(rawPublishedAt).toISOString()
      : status === 'published'
        ? now
        : null;

    store.articles.unshift({
      id: store.nextIds.article++,
      title,
      slug,
      excerpt: excerpt.slice(0, 300),
      body,
      image: '',
      uploadedImage,
      sourceUrl: '',
      status,
      author,
      publishedAt,
      createdAt: now,
      updatedAt: now,
      categoryId,
    });
    saveStore();
    addFlash(req, 'success', `Artikel "${title}" berhasil dibuat.`);
    res.redirect('/dashboard/articles/');
  }
);

app.get('/dashboard/articles/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const article = store.articles.find(
    (a) => a.id === Number(req.params.id) && !a.sourceUrl
  );
  if (!article) {
    addFlash(req, 'error', 'Artikel tidak ditemukan.');
    res.redirect('/dashboard/articles/');
    return;
  }
  res.render('admin_article_form', {
    pageTitle: 'Edit Artikel',
    buttonText: 'Simpan Perubahan',
    isEdit: true,
    categories: store.categories,
    article,
    actionUrl: `/dashboard/articles/${article.id}/edit/`,
  });
});

app.post(
  '/dashboard/articles/:id/edit/',
  requireStaff,
  uploadArticleImage.single('uploaded_image'),
  (req: Request, res: Response) => {
    const article = store.articles.find(
      (a) => a.id === Number(req.params.id) && !a.sourceUrl
    );
    if (!article) {
      addFlash(req, 'error', 'Artikel tidak ditemukan.');
      res.redirect('/dashboard/articles/');
      return;
    }

    const title = String(req.body.title || '').trim();
    const excerpt = String(req.body.excerpt || '').trim();
    const body = sanitizeArticleHtml(String(req.body.body || ''));
    const categoryId = req.body.category ? Number(req.body.category) : null;
    const author = String(req.body.author || 'Socialyze Team').trim() || 'Socialyze Team';
    const status = req.body.status === 'draft' ? 'draft' : 'published';
    const rawPublishedAt = String(req.body.published_at || '').trim();
    const clearImage = req.body.clear_image === 'on';

    if (!title || !excerpt || !body) {
      addFlash(req, 'error', 'Judul, ringkasan, dan isi artikel wajib diisi.');
      res.redirect(`/dashboard/articles/${article.id}/edit/`);
      return;
    }

    article.title = title;
    article.excerpt = excerpt.slice(0, 300);
    article.body = body;
    article.categoryId = categoryId;
    article.author = author;
    article.status = status;
    if (clearImage) {
      article.uploadedImage = '';
      article.image = '';
    }
    if (req.file) {
      article.uploadedImage = `/uploads/articles/${req.file.filename}`;
    }
    if (rawPublishedAt) {
      article.publishedAt = new Date(rawPublishedAt).toISOString();
    } else if (status === 'published' && !article.publishedAt) {
      article.publishedAt = new Date().toISOString();
    }
    article.updatedAt = new Date().toISOString();
    saveStore();

    addFlash(req, 'success', `Artikel "${article.title}" berhasil diperbarui.`);
    res.redirect('/dashboard/articles/');
  }
);

app.get('/dashboard/articles/:id/preview/', requireStaff, (req: Request, res: Response) => {
  const article = store.articles.find((a) => a.id === Number(req.params.id));
  if (!article) {
    res.status(404).redirect('/dashboard/articles/');
    return;
  }
  res.render('article_detail', {
    pageTitle: `Preview: ${article.title} — Socialyze`,
    article: {
      ...article,
      category: store.categories.find((c) => c.id === article.categoryId) || null,
    },
    isPreview: true,
  });
});

app.post('/dashboard/articles/:id/publish/', requireStaff, (req: Request, res: Response) => {
  const article = store.articles.find((a) => a.id === Number(req.params.id));
  if (article) {
    article.status = 'published';
    article.publishedAt = article.publishedAt || new Date().toISOString();
    article.updatedAt = new Date().toISOString();
    saveStore();
    addFlash(req, 'success', `Artikel "${article.title}" berhasil diterbitkan.`);
  }
  res.redirect('/dashboard/articles/');
});

app.post('/dashboard/articles/:id/unpublish/', requireStaff, (req: Request, res: Response) => {
  const article = store.articles.find((a) => a.id === Number(req.params.id));
  if (article) {
    article.status = 'draft';
    article.updatedAt = new Date().toISOString();
    saveStore();
    addFlash(req, 'success', `Artikel "${article.title}" dijadikan draft.`);
  }
  res.redirect('/dashboard/articles/');
});

app.post('/dashboard/articles/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const idx = store.articles.findIndex((a) => a.id === Number(req.params.id));
  if (idx !== -1) {
    const title = store.articles[idx].title;
    store.articles.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Artikel "${title}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/articles/');
});

app.post('/dashboard/categories/add/', requireStaff, (req: Request, res: Response) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  if (!name) {
    addFlash(req, 'error', 'Nama kategori wajib diisi.');
    res.redirect('/dashboard/articles/');
    return;
  }
  if (store.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    addFlash(req, 'error', `Kategori "${name}" sudah ada.`);
    res.redirect('/dashboard/articles/');
    return;
  }
  store.categories.push({
    id: store.nextIds.category++,
    name,
    slug: slugify(name),
    description,
  });
  saveStore();
  addFlash(req, 'success', `Kategori "${name}" berhasil ditambahkan.`);
  res.redirect('/dashboard/articles/');
});

app.post('/dashboard/categories/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const catId = Number(req.params.id);
  const idx = store.categories.findIndex((c) => c.id === catId);
  if (idx !== -1) {
    const name = store.categories[idx].name;
    store.categories.splice(idx, 1);
    store.articles.forEach((a) => {
      if (a.categoryId === catId) a.categoryId = null;
    });
    saveStore();
    addFlash(req, 'success', `Kategori "${name}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/articles/');
});

// ==========================================
// ADMIN USERS MANAGEMENT
// ==========================================

app.get('/dashboard/users/', requireStaff, (_req: Request, res: Response) => {
  const users = store.users.map((u) => ({
    ...u,
    orderCount: store.orders.filter(
      (o) => o.userId === u.id || o.email.toLowerCase() === u.email.toLowerCase()
    ).length,
  }));
  res.render('admin_users', {
    users,
    totalUsers: users.length,
  });
});

app.post('/dashboard/users/:id/toggle-active/', requireStaff, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const target = store.users.find((u) => u.id === Number(req.params.id));
  if (!target) {
    addFlash(req, 'error', 'Pengguna tidak ditemukan.');
  } else if (target.id === currentUser.id) {
    addFlash(req, 'error', 'Tidak dapat menonaktifkan akun Anda sendiri.');
  } else {
    target.isActive = !target.isActive;
    saveStore();
    addFlash(
      req,
      'success',
      `Status akun ${target.username} diubah menjadi ${target.isActive ? 'Aktif' : 'Nonaktif'}.`
    );
  }
  res.redirect('/dashboard/users/');
});

app.post('/dashboard/users/:id/toggle-staff/', requireStaff, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const target = store.users.find((u) => u.id === Number(req.params.id));
  if (!target) {
    addFlash(req, 'error', 'Pengguna tidak ditemukan.');
  } else if (target.id === currentUser.id) {
    addFlash(req, 'error', 'Tidak dapat mengubah peran admin akun Anda sendiri.');
  } else {
    target.isStaff = !target.isStaff;
    saveStore();
    addFlash(
      req,
      'success',
      `Peran akun ${target.username} diubah menjadi ${target.isStaff ? 'Admin/Staff' : 'Pengguna Biasa'}.`
    );
  }
  res.redirect('/dashboard/users/');
});

app.post('/dashboard/users/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const id = Number(req.params.id);
  if (id === currentUser.id) {
    addFlash(req, 'error', 'Tidak dapat menghapus akun yang sedang login.');
    res.redirect('/dashboard/users/');
    return;
  }
  const idx = store.users.findIndex((u) => u.id === id);
  if (idx !== -1) {
    const uname = store.users[idx].username;
    store.users.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Pengguna "${uname}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/users/');
});

// ==========================================
// ADMIN PROFILE
// ==========================================

app.get('/admin-profile/', requireStaff, (_req: Request, res: Response) => {
  res.render('profile', {
    pageTitle: 'Pengaturan Akun Admin — Socialyze',
    heading: 'Perbarui Profil Admin',
    backUrl: '/dashboard/',
  });
});

app.post('/admin-profile/', requireStaff, (req: Request, res: Response) => {
  const currentUser = res.locals.user as User;
  const firstName = String(req.body.firstName || '').trim();
  const lastName = String(req.body.lastName || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const phone = String(req.body.phone || '').trim();
  const newPassword = String(req.body.newPassword || '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    addFlash(req, 'error', 'Format email tidak valid.');
    res.redirect('/admin-profile/');
    return;
  }
  const dup = store.users.some(
    (u) => u.id !== currentUser.id && u.email.toLowerCase() === email
  );
  if (dup) {
    addFlash(req, 'error', 'Email sudah digunakan oleh akun lain.');
    res.redirect('/admin-profile/');
    return;
  }

  currentUser.firstName = firstName;
  currentUser.lastName = lastName;
  currentUser.email = email;
  currentUser.phone = phone;
  if (newPassword) {
    if (newPassword.length < 6) {
      addFlash(req, 'error', 'Kata sandi baru minimal 6 karakter.');
      res.redirect('/admin-profile/');
      return;
    }
    currentUser.passwordHash = bcrypt.hashSync(newPassword, 10);
  }
  saveStore();
  addFlash(req, 'success', 'Profil admin berhasil diperbarui.');
  res.redirect('/admin-profile/');
});

// ==========================================
// ADMIN FAQ CRUD
// ==========================================

app.get('/dashboard/faqs/', requireStaff, (_req: Request, res: Response) => {
  const faqs = [...store.faqs].sort(
    (a, b) => a.displayOrder - b.displayOrder || a.id - b.id
  );
  res.render('admin_faqs', {
    faqs,
    totalFaqs: faqs.length,
  });
});

app.get('/dashboard/faqs/add/', requireStaff, (_req: Request, res: Response) => {
  res.render('admin_faq_form', {
    pageTitle: 'Tambah FAQ Baru',
    buttonText: 'Simpan FAQ',
    faq: {
      question: '',
      answer: '',
      isActive: true,
      displayOrder: store.faqs.length + 1,
    },
    actionUrl: '/dashboard/faqs/add/',
  });
});

app.post('/dashboard/faqs/add/', requireStaff, (req: Request, res: Response) => {
  const question = String(req.body.question || '').trim();
  const answer = String(req.body.answer || '').trim();
  const isActive = req.body.isActive === 'on';
  const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

  if (!question || !answer) {
    addFlash(req, 'error', 'Pertanyaan dan jawaban FAQ wajib diisi.');
    res.redirect('/dashboard/faqs/add/');
    return;
  }

  const now = new Date().toISOString();
  store.faqs.push({
    id: store.nextIds.faq++,
    question,
    answer,
    isActive,
    displayOrder,
    createdAt: now,
    updatedAt: now,
  });
  saveStore();
  addFlash(req, 'success', 'FAQ baru berhasil ditambahkan.');
  res.redirect('/dashboard/faqs/');
});

app.get('/dashboard/faqs/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const faq = store.faqs.find((f) => f.id === Number(req.params.id));
  if (!faq) {
    addFlash(req, 'error', 'FAQ tidak ditemukan.');
    res.redirect('/dashboard/faqs/');
    return;
  }
  res.render('admin_faq_form', {
    pageTitle: 'Edit FAQ',
    buttonText: 'Simpan Perubahan',
    faq,
    actionUrl: `/dashboard/faqs/${faq.id}/edit/`,
  });
});

app.post('/dashboard/faqs/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const faq = store.faqs.find((f) => f.id === Number(req.params.id));
  if (!faq) {
    addFlash(req, 'error', 'FAQ tidak ditemukan.');
    res.redirect('/dashboard/faqs/');
    return;
  }

  const question = String(req.body.question || '').trim();
  const answer = String(req.body.answer || '').trim();
  const isActive = req.body.isActive === 'on';
  const displayOrder = Math.max(0, Number(req.body.displayOrder || 0));

  if (!question || !answer) {
    addFlash(req, 'error', 'Pertanyaan dan jawaban FAQ wajib diisi.');
    res.redirect(`/dashboard/faqs/${faq.id}/edit/`);
    return;
  }

  faq.question = question;
  faq.answer = answer;
  faq.isActive = isActive;
  faq.displayOrder = displayOrder;
  faq.updatedAt = new Date().toISOString();
  saveStore();
  addFlash(req, 'success', 'FAQ berhasil diperbarui.');
  res.redirect('/dashboard/faqs/');
});

app.post('/dashboard/faqs/:id/toggle/', requireStaff, (req: Request, res: Response) => {
  const faq = store.faqs.find((f) => f.id === Number(req.params.id));
  if (faq) {
    faq.isActive = !faq.isActive;
    faq.updatedAt = new Date().toISOString();
    saveStore();
    addFlash(
      req,
      'success',
      `FAQ "${faq.question}" diubah menjadi ${faq.isActive ? 'Aktif' : 'Nonaktif'}.`
    );
  }
  res.redirect('/dashboard/faqs/');
});

app.post('/dashboard/faqs/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const idx = store.faqs.findIndex((f) => f.id === Number(req.params.id));
  if (idx !== -1) {
    store.faqs.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', 'FAQ berhasil dihapus.');
  }
  res.redirect('/dashboard/faqs/');
});

// ==========================================
// ADMIN ABOUT US (TENTANG KAMI)
// ==========================================

app.get('/dashboard/about/', requireStaff, (_req: Request, res: Response) => {
  res.render('admin_about', {
    about: store.aboutContent,
  });
});

app.post('/dashboard/about/', requireStaff, (req: Request, res: Response) => {
  const eyebrow = String(req.body.eyebrow || '').trim() || 'A LITTLE ABOUT US';
  const headingLine1 = String(req.body.headingLine1 || '').trim() || 'Creative minds.';
  const headingAccent = String(req.body.headingAccent || '').trim() || 'Real connection.';
  const description = String(req.body.description || '').trim();
  const ctaText = String(req.body.ctaText || '').trim() || 'Let’s make something ↗';
  const ctaUrl = String(req.body.ctaUrl || '').trim() || '#contact';
  const markText = String(req.body.markText || '').trim() || 'S✳C';
  const heroEstText = String(req.body.heroEstText || '').trim() || 'Est. 2026 · Makassar';

  if (!description) {
    addFlash(req, 'error', 'Deskripsi Tentang Kami wajib diisi.');
    res.redirect('/dashboard/about/');
    return;
  }

  store.aboutContent = {
    eyebrow,
    headingLine1,
    headingAccent,
    description,
    ctaText,
    ctaUrl,
    markText,
    heroEstText,
    updatedAt: new Date().toISOString(),
  };
  saveStore();
  addFlash(req, 'success', 'Informasi Tentang Kami berhasil diperbarui.');
  res.redirect('/dashboard/about/');
});

// ==========================================
// ADMIN KELOLA HASIL LAYANAN (DELIVERABLES)
// ==========================================

app.get('/dashboard/results/', requireStaff, (req: Request, res: Response) => {
  const selectedOrderId = req.query.orderId ? Number(req.query.orderId) : null;
  const orders = [...store.orders].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const deliverables = [...store.deliverables]
    .filter((d) => !selectedOrderId || d.orderId === selectedOrderId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((d) => ({
      ...d,
      order: store.orders.find((o) => o.id === d.orderId) || null,
    }));

  res.render('admin_results', {
    orders,
    deliverables,
    selectedOrderId,
  });
});

app.post(
  '/dashboard/results/add/',
  requireStaff,
  uploadDeliverableFiles.array('files', 10),
  (req: Request, res: Response) => {
    const orderId = Number(req.body.orderId || 0);
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const adminNotes = String(req.body.adminNotes || '').trim();
    const newOrderStatus = String(req.body.orderStatus || '') as OrderStatus;
    const uploaded = (req.files as Express.Multer.File[]) || [];

    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      addFlash(req, 'error', 'Pilih pesanan pelanggan yang valid.');
      res.redirect('/dashboard/results/');
      return;
    }

    if (!title) {
      addFlash(req, 'error', 'Judul hasil pekerjaan wajib diisi.');
      res.redirect(`/dashboard/results/?orderId=${order.id}`);
      return;
    }

    if (uploaded.length === 0) {
      addFlash(req, 'error', 'Unggah minimal satu file hasil pekerjaan.');
      res.redirect(`/dashboard/results/?orderId=${order.id}`);
      return;
    }

    const now = new Date().toISOString();
    const files: DeliverableFile[] = uploaded.map((f) => ({
      id: crypto.randomBytes(6).toString('hex'),
      originalName: f.originalname || f.filename,
      filename: f.filename,
      url: `/uploads/deliverables/${f.filename}`,
      size: f.size,
      mimeType: f.mimetype || 'application/octet-stream',
      uploadedAt: now,
    }));

    store.deliverables.unshift({
      id: store.nextIds.deliverable++,
      orderId: order.id,
      orderReference: order.reference,
      userId: order.userId,
      customerEmail: order.email,
      title,
      description,
      adminNotes,
      files,
      createdAt: now,
      updatedAt: now,
    });

    if (ORDER_STATUSES.includes(newOrderStatus)) {
      order.status = newOrderStatus;
    }

    saveStore();
    addFlash(
      req,
      'success',
      `Hasil layanan "${title}" (${files.length} file) berhasil diunggah untuk pesanan ${order.reference}.`
    );
    res.redirect(`/dashboard/results/?orderId=${order.id}`);
  }
);

app.get('/dashboard/results/:id/edit/', requireStaff, (req: Request, res: Response) => {
  const deliverable = store.deliverables.find((d) => d.id === Number(req.params.id));
  if (!deliverable) {
    addFlash(req, 'error', 'Data hasil layanan tidak ditemukan.');
    res.redirect('/dashboard/results/');
    return;
  }
  const order = store.orders.find((o) => o.id === deliverable.orderId) || null;
  res.render('admin_result_edit', {
    deliverable,
    order,
  });
});

app.post(
  '/dashboard/results/:id/edit/',
  requireStaff,
  uploadDeliverableFiles.array('files', 10),
  (req: Request, res: Response) => {
    const deliverable = store.deliverables.find((d) => d.id === Number(req.params.id));
    if (!deliverable) {
      addFlash(req, 'error', 'Data hasil layanan tidak ditemukan.');
      res.redirect('/dashboard/results/');
      return;
    }

    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const adminNotes = String(req.body.adminNotes || '').trim();
    const newOrderStatus = String(req.body.orderStatus || '') as OrderStatus;
    const replaceExisting = req.body.replaceExisting === 'on';
    const uploaded = (req.files as Express.Multer.File[]) || [];

    if (!title) {
      addFlash(req, 'error', 'Judul hasil pekerjaan wajib diisi.');
      res.redirect(`/dashboard/results/${deliverable.id}/edit/`);
      return;
    }

    const now = new Date().toISOString();
    deliverable.title = title;
    deliverable.description = description;
    deliverable.adminNotes = adminNotes;
    deliverable.updatedAt = now;

    if (uploaded.length > 0) {
      const newFiles: DeliverableFile[] = uploaded.map((f) => ({
        id: crypto.randomBytes(6).toString('hex'),
        originalName: f.originalname || f.filename,
        filename: f.filename,
        url: `/uploads/deliverables/${f.filename}`,
        size: f.size,
        mimeType: f.mimetype || 'application/octet-stream',
        uploadedAt: now,
      }));
      if (replaceExisting) {
        for (const oldF of deliverable.files) {
          const p = path.join(uploadDirDeliverables, path.basename(oldF.filename));
          try {
            if (fs.existsSync(p)) fs.unlinkSync(p);
          } catch {
            // ignore read-only fs unlink error
          }
        }
        deliverable.files = newFiles;
      } else {
        deliverable.files.push(...newFiles);
      }
    }

    const order = store.orders.find((o) => o.id === deliverable.orderId);
    if (order && ORDER_STATUSES.includes(newOrderStatus)) {
      order.status = newOrderStatus;
    }

    saveStore();
    addFlash(req, 'success', `Hasil layanan "${deliverable.title}" berhasil diperbarui.`);
    res.redirect(`/dashboard/results/${deliverable.id}/edit/`);
  }
);

app.post(
  '/dashboard/results/:id/files/:fileId/delete/',
  requireStaff,
  (req: Request, res: Response) => {
    const deliverable = store.deliverables.find((d) => d.id === Number(req.params.id));
    if (!deliverable) {
      res.redirect('/dashboard/results/');
      return;
    }
    const fIdx = deliverable.files.findIndex((f) => f.id === req.params.fileId);
    if (fIdx !== -1) {
      const removed = deliverable.files[fIdx];
      const fullPath = path.join(uploadDirDeliverables, path.basename(removed.filename));
      try {
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
      } catch {
        // ignore read-only fs unlink error
      }
      deliverable.files.splice(fIdx, 1);
      deliverable.updatedAt = new Date().toISOString();
      saveStore();
      addFlash(req, 'success', `File "${removed.originalName}" berhasil dihapus.`);
    }
    res.redirect(`/dashboard/results/${deliverable.id}/edit/`);
  }
);

app.post('/dashboard/results/:id/delete/', requireStaff, (req: Request, res: Response) => {
  const idx = store.deliverables.findIndex((d) => d.id === Number(req.params.id));
  if (idx !== -1) {
    const target = store.deliverables[idx];
    for (const f of target.files) {
      const fullPath = path.join(uploadDirDeliverables, path.basename(f.filename));
      try {
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
      } catch {
        // ignore read-only fs unlink error
      }
    }
    store.deliverables.splice(idx, 1);
    saveStore();
    addFlash(req, 'success', `Hasil layanan "${target.title}" berhasil dihapus.`);
  }
  res.redirect('/dashboard/results/');
});

app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  if (req.path.startsWith('/api/')) {
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
    return;
  }
  res.status(500).render('not_found', {
    pageTitle: 'Terjadi Kesalahan — Socialyze',
    message: 'Halaman gagal dimuat. Silakan coba kembali.',
    backUrl: '/',
  });
});

export default app;

if (!IS_VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Socialyze Creative server running on http://${HOST}:${PORT}`);
  });
}
