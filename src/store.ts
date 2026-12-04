import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';

export type OrderStatus =
  | 'Menunggu Konfirmasi'
  | 'Sedang Ditinjau'
  | 'Selesai'
  | 'Dibatalkan';

export type PaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';

export type ConsultationStatus =
  | 'Menunggu ditinjau'
  | 'Sedang ditindaklanjuti'
  | 'Selesai';

export interface User {
  id: number;
  username: string;
  email: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  phone: string;
  isStaff: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ServiceItem {
  id: number;
  name: string;
  categoryLabel: string;
  icon: string;
  description: string;
  isActive: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PackageItem {
  id: number;
  name: string;
  badgeLabel: string;
  symbol: string;
  description: string;
  price: number;
  period: string;
  mainFeatures: string[];
  detailHeading: string;
  detailFeatures: string[];
  detailNote: string;
  isPopular: boolean;
  isActive: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioItem {
  id: number;
  title: string;
  category: 'branding' | 'social' | 'content';
  categoryLabel: string;
  year: string;
  description: string;
  image: string;
  placeholderLabel: string;
  isActive: boolean;
  displayOrder: number;
  createdAt: string;
}

export interface FaqItem {
  id: number;
  question: string;
  answer: string;
  isActive: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AboutContent {
  eyebrow: string;
  headingLine1: string;
  headingAccent: string;
  description: string;
  ctaText: string;
  ctaUrl: string;
  markText: string;
  heroEstText: string;
  updatedAt: string;
}

export interface DeliverableFile {
  id: string;
  originalName: string;
  filename: string;
  url: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
}

export interface DeliverableItem {
  id: number;
  orderId: number;
  orderReference: string;
  userId: number | null;
  customerEmail: string;
  title: string;
  description: string;
  adminNotes: string;
  files: DeliverableFile[];
  createdAt: string;
  updatedAt: string;
}

export interface ArticleCategory {
  id: number;
  name: string;
  slug: string;
  description: string;
}

export interface ArticleItem {
  id: number;
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  image: string;
  uploadedImage: string;
  sourceUrl: string;
  status: 'draft' | 'published';
  author: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  categoryId: number | null;
}

export interface OrderLineItem {
  name: string;
  price: number;
}

export interface OrderItem {
  id: number;
  reference: string;
  customerToken: string;
  userId: number | null;
  name: string;
  email: string;
  phone: string;
  notes: string;
  paymentMethod: string;
  paymentLabel: string;
  paymentStatus: PaymentStatus;
  paidAt: string | null;
  midtransOrderId?: string;
  snapRedirectUrl?: string;
  items: OrderLineItem[];
  total: number;
  status: OrderStatus | string;
  createdAt: string;
}

export interface ConsultationItem {
  id: number;
  reference: string;
  name: string;
  email: string;
  service: string;
  budget: string;
  brief: string;
  status: ConsultationStatus;
  createdAt: string;
}

export interface StoreData {
  nextIds: {
    user: number;
    service: number;
    package: number;
    portfolio: number;
    faq: number;
    deliverable: number;
    category: number;
    article: number;
    order: number;
    consultation: number;
  };
  users: User[];
  services: ServiceItem[];
  packages: PackageItem[];
  portfolios: PortfolioItem[];
  faqs: FaqItem[];
  aboutContent: AboutContent;
  deliverables: DeliverableItem[];
  categories: ArticleCategory[];
  articles: ArticleItem[];
  orders: OrderItem[];
  consultations: ConsultationItem[];
}

export const ORDER_STATUSES: OrderStatus[] = [
  'Menunggu Konfirmasi',
  'Sedang Ditinjau',
  'Selesai',
  'Dibatalkan',
];

export const PAYMENT_STATUSES: PaymentStatus[] = [
  'PENDING',
  'SUCCESS',
  'FAILED',
  'CANCELLED',
];

export const CONSULTATION_STATUSES: ConsultationStatus[] = [
  'Menunggu ditinjau',
  'Sedang ditindaklanjuti',
  'Selesai',
];

const IS_VERCEL = Boolean(process.env.VERCEL);
const BUNDLED_DATA_DIR = path.resolve(process.cwd(), 'data');
const BUNDLED_DB_FILE = path.join(BUNDLED_DATA_DIR, 'db.json');
const DATA_DIR = IS_VERCEL ? '/tmp/socialyze-data' : BUNDLED_DATA_DIR;
const DB_FILE = path.join(DATA_DIR, 'db.json');

function createDefaultFaqs(now: string): FaqItem[] {
  return [
    {
      id: 1,
      question: 'Apa itu branding?',
      answer:
        'Branding adalah cara membuat usaha kamu punya identitas yang jelas, biar orang mudah ingat dan percaya.',
      isActive: true,
      displayOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 2,
      question: 'Kenapa branding penting untuk UMKM?',
      answer:
        'Supaya usaha kamu terlihat lebih profesional, beda dari pesaing, dan lebih gampang menarik pelanggan.',
      isActive: true,
      displayOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 3,
      question: 'Apa yang kalian bantu?',
      answer:
        'Kami bantu bikin strategi, desain visual (logo, warna, tampilan), dan konten yang sesuai dengan tujuan usaha kamu.',
      isActive: true,
      displayOrder: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 4,
      question: 'Apakah harus punya modal besar?',
      answer:
        'Tidak. Layanan kami bisa disesuaikan dengan kebutuhan dan kemampuan UMKM, mulai dari yang kecil sampai berkembang.',
      isActive: true,
      displayOrder: 4,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 5,
      question: 'Bagaimana cara mulai kerja sama?',
      answer:
        'Kamu cukup cerita tentang usaha dan tujuanmu, lalu kami susun solusi kreatif yang pas untukmu.',
      isActive: true,
      displayOrder: 5,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 6,
      question: 'Berapa lama prosesnya?',
      answer:
        'Biasanya butuh beberapa minggu, tergantung paket dan kebutuhan usaha kamu.',
      isActive: true,
      displayOrder: 6,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function createDefaultAbout(now: string): AboutContent {
  return {
    eyebrow: 'A LITTLE ABOUT US',
    headingLine1: 'Creative minds.',
    headingAccent: 'Real connection.',
    description:
      'Socialyze adalah creative agency untuk UMKM yang ingin tampil lebih percaya diri. Kami percaya desain yang baik bukan hanya terlihat menarik, tetapi juga membantu brand berkomunikasi dengan orang yang tepat.',
    ctaText: 'Let’s make something ↗',
    ctaUrl: '#contact',
    markText: 'S✳C',
    heroEstText: 'Est. 2026 · Makassar',
    updatedAt: now,
  };
}

function createInitialStore(): StoreData {
  const now = new Date().toISOString();
  return {
    nextIds: {
      user: 3,
      service: 5,
      package: 4,
      portfolio: 4,
      faq: 7,
      deliverable: 1,
      category: 5,
      article: 4,
      order: 2,
      consultation: 2,
    },
    users: [
      {
        id: 1,
        username: 'admin',
        email: 'admin@socialyze.id',
        passwordHash: bcrypt.hashSync('admin123', 10),
        firstName: 'Admin',
        lastName: 'Socialyze',
        phone: '081234567890',
        isStaff: true,
        isActive: true,
        createdAt: now,
      },
      {
        id: 2,
        username: 'pelanggan',
        email: 'pelanggan@socialyze.id',
        passwordHash: bcrypt.hashSync('user123', 10),
        firstName: 'Nadia',
        lastName: 'Putri',
        phone: '081298765432',
        isStaff: false,
        isActive: true,
        createdAt: now,
      },
    ],
    services: [
      {
        id: 1,
        name: 'Branding & Visual Identity',
        categoryLabel: '01 / BRAND',
        icon: '✳',
        description:
          'Kami merancang logo, sistem warna, tipografi, dan panduan visual agar brand UMKM tampil konsisten dan mudah diingat.',
        isActive: true,
        displayOrder: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 2,
        name: 'Social Media Management',
        categoryLabel: '02 / SOCIAL',
        icon: '◎',
        description:
          'Perencanaan kalender konten, copywriting, desain feed, hingga optimasi jadwal tayang untuk menumbuhkan audiens secara organik.',
        isActive: true,
        displayOrder: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 3,
        name: 'Content Creation',
        categoryLabel: '03 / CONTENT',
        icon: '✦',
        description:
          'Produksi visual kreatif, carousel edukatif, dan video pendek Reels/TikTok yang relevan dengan karakter target market kamu.',
        isActive: true,
        displayOrder: 3,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 4,
        name: 'Digital Campaign & Ads',
        categoryLabel: '04 / STRATEGY',
        icon: '✺',
        description:
          'Strategi peluncuran produk dan kampanye iklan terukur untuk mendorong awareness, interaksi, dan konversi penjualan.',
        isActive: true,
        displayOrder: 4,
        createdAt: now,
        updatedAt: now,
      },
    ],
    packages: [
      {
        id: 1,
        name: 'Paket Starter Branding',
        badgeLabel: 'STARTER BRANDING',
        symbol: '✳',
        description:
          'Bangun identitas visual bisnis yang profesional, konsisten, dan mudah dikenali.',
        price: 700000,
        period: '/ project',
        mainFeatures: [
          '1 desain logo utama',
          '2 alternatif konsep logo',
          'Palet warna dan rekomendasi tipografi',
          'Mini brand guide',
        ],
        detailHeading: 'DETAIL PAKET & REVISI',
        detailFeatures: [
          'Desain kartu nama atau business card',
          'Panduan penggunaan logo sederhana',
          'File final format PNG, JPG, dan PDF',
          '3 kali revisi desain',
          'Konsultasi konsep branding',
          'Estimasi pengerjaan 5–7 hari kerja',
        ],
        detailNote: '',
        isPopular: false,
        isActive: true,
        displayOrder: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 2,
        name: 'Paket Silver Sosial Media',
        badgeLabel: 'SILVER SOCIAL MEDIA',
        symbol: '◎',
        description:
          'Kelola media sosial dengan konten kreatif dan perencanaan yang konsisten.',
        price: 1600000,
        period: '/ bulan',
        mainFeatures: [
          '12 desain konten feed Instagram',
          '4 video pendek Reels atau TikTok',
          'Caption dan copywriting konten',
          'Kalender konten bulanan',
        ],
        detailHeading: 'DETAIL PAKET & REVISI',
        detailFeatures: [
          'Riset ide dan tema konten',
          'Rekomendasi hashtag yang relevan',
          'Desain mengikuti identitas visual brand',
          '3 kali revisi desain/konten',
          'Rekomendasi waktu publikasi',
          'Laporan performa konten sederhana setiap bulan',
        ],
        detailNote: '',
        isPopular: true,
        isActive: true,
        displayOrder: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 3,
        name: 'Paket Gold Digital Strategy',
        badgeLabel: 'GOLD DIGITAL STRATEGY',
        symbol: '✺',
        description:
          'Strategi pemasaran digital terpadu untuk memperkuat brand dan menjangkau audiens.',
        price: 2500000,
        period: '/ bulan',
        mainFeatures: [
          '20 desain konten media sosial',
          '8 video pendek Reels atau TikTok',
          'Strategi dan kalender konten bulanan',
          'Perencanaan kampanye digital dan Ads',
        ],
        detailHeading: 'DETAIL PAKET & PENGELOLAAN',
        detailFeatures: [
          'Analisis target audiens dan karakter brand',
          'Copywriting dan caption konten',
          'Pengaturan dan monitoring kampanye iklan',
          '3 kali revisi desain/konten',
          'Evaluasi performa konten dan kampanye',
          'Laporan pemasaran bulanan dan rekomendasi optimasi',
        ],
        detailNote: 'Biaya anggaran iklan (ad spend) tidak termasuk harga paket.',
        isPopular: false,
        isActive: true,
        displayOrder: 3,
        createdAt: now,
        updatedAt: now,
      },
    ],
    portfolios: [
      {
        id: 1,
        title: 'Bold Identity',
        category: 'branding',
        categoryLabel: 'BRANDING',
        year: '2026',
        description:
          'Eksplorasi identitas visual dengan karakter tegas dan palet warna berani.',
        image: '/static/website/images/porto-1.jpg',
        placeholderLabel: 'STUDIO<br>01',
        isActive: true,
        displayOrder: 1,
        createdAt: now,
      },
      {
        id: 2,
        title: 'Social Presence',
        category: 'social',
        categoryLabel: 'SOCIAL MEDIA',
        year: '2026',
        description:
          'Konsep konten media sosial dengan sistem desain yang konsisten.',
        image: '/static/website/images/porto-2.jpg',
        placeholderLabel: 'SOCIAL<br>02',
        isActive: true,
        displayOrder: 2,
        createdAt: now,
      },
      {
        id: 3,
        title: 'Campaign Play',
        category: 'content',
        categoryLabel: 'CONTENT',
        year: '2026',
        description: 'Konsep visual campaign yang playful dan mudah dikenali.',
        image: '/static/website/images/porto-3.jpg',
        placeholderLabel: 'CAMPAIGN<br>03',
        isActive: true,
        displayOrder: 3,
        createdAt: now,
      },
    ],
    faqs: createDefaultFaqs(now),
    aboutContent: createDefaultAbout(now),
    deliverables: [],
    categories: [
      {
        id: 1,
        name: 'Branding',
        slug: 'branding',
        description: 'Artikel seputar identitas visual dan strategi brand.',
      },
      {
        id: 2,
        name: 'Social Media',
        slug: 'social-media',
        description: 'Tips dan strategi pertumbuhan media sosial.',
      },
      {
        id: 3,
        name: 'Digital Strategy',
        slug: 'digital-strategy',
        description: 'Perencanaan kampanye digital dan konversi.',
      },
      {
        id: 4,
        name: 'UMKM Tips',
        slug: 'umkm-tips',
        description: 'Panduan praktis membangun bisnis UMKM.',
      },
    ],
    articles: [
      {
        id: 1,
        title: 'Cara Membangun Identitas Visual yang Konsisten untuk UMKM',
        slug: 'cara-membangun-identitas-visual-umkm',
        excerpt:
          'Pelajari langkah praktis menyusun logo, warna, dan gaya komunikasi visual agar brand lebih mudah diingat pelanggan.',
        body: '<p>Identitas visual bukan sekadar logo yang bagus, melainkan bagaimana seluruh titik sentuh brand Anda terasa konsisten dan dapat dipercaya.</p><h3>1. Tentukan Kepribadian Brand</h3><p>Mulailah dengan memahami siapa target audiens Anda dan nilai utama yang ingin disampaikan bisnis.</p><h3>2. Gunakan Palet Warna Terbatas</h3><p>Pilih 1–2 warna utama dan 1 warna aksen yang konsisten dipakai di kemasan, feed Instagram, hingga website.</p>',
        image: '/static/website/images/porto-1.jpg',
        uploadedImage: '',
        sourceUrl: '',
        status: 'published',
        author: 'Socialyze Team',
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
        categoryId: 1,
      },
      {
        id: 2,
        title: 'Formula Kalender Konten Bulanan agar Feed Tetap Rapi & Relevan',
        slug: 'formula-kalender-konten-bulanan',
        excerpt:
          'Susun pilar konten edukasi, storytelling, dan promosi secara seimbang agar audiens tidak bosan.',
        body: '<p>Banyak bisnis kehabisan ide di minggu kedua karena belum membagi pilar konten secara terstruktur.</p><h3>Pembagian Pilar 40-30-30</h3><ul><li><strong>40% Edukasi & Nilai:</strong> Tips yang bermanfaat untuk audiens.</li><li><strong>30% Storytelling & Behind the Scene:</strong> Membangun kedekatan emosional.</li><li><strong>30% Penawaran Produk:</strong> Mengubah perhatian menjadi penjualan.</li></ul>',
        image: '/static/website/images/porto-2.jpg',
        uploadedImage: '',
        sourceUrl: '',
        status: 'published',
        author: 'Socialyze Team',
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
        categoryId: 2,
      },
      {
        id: 3,
        title: 'Mengapa Campaign Visual yang Playful Lebih Cepat Menarik Perhatian',
        slug: 'campaign-visual-playful-menarik-perhatian',
        excerpt:
          'Di tengah linimasa yang padat, pendekatan visual yang berani membantu brand berhenti di-scroll.',
        body: '<p>Audiens media sosial memutuskan dalam hitungan detik apakah mereka akan berhenti melihat konten Anda atau terus menggulir layar.</p><p>Eksperimen warna kontras, tipografi ekspresif, dan pesan singkat yang tepat sasaran terbukti meningkatkan engagement rate kampanye UMKM.</p>',
        image: '/static/website/images/porto-3.jpg',
        uploadedImage: '',
        sourceUrl: '',
        status: 'published',
        author: 'Socialyze Team',
        publishedAt: now,
        createdAt: now,
        updatedAt: now,
        categoryId: 3,
      },
    ],
    orders: [
      {
        id: 1,
        reference: 'SOC-DEMO001',
        customerToken: crypto.randomUUID(),
        userId: 2,
        name: 'Nadia Putri',
        email: 'pelanggan@socialyze.id',
        phone: '081298765432',
        notes: 'Fokus konten Ramadhan & katalog produk skincare.',
        paymentMethod: 'QRIS',
        paymentLabel: 'QRIS (demo)',
        paymentStatus: 'SUCCESS',
        paidAt: now,
        items: [{ name: 'Paket Silver Sosial Media', price: 1600000 }],
        total: 1600000,
        status: 'Sedang Ditinjau',
        createdAt: now,
      },
    ],
    consultations: [
      {
        id: 1,
        reference: 'CON-DEMO001',
        name: 'Raka Pratama',
        email: 'raka@kopinusantara.id',
        service: 'Branding & Visual Identity',
        budget: 'Rp750.000–Rp1.500.000',
        brief:
          'Kami sedang menyiapkan rebranding kemasan kopi literan dan membutuhkan panduan visual untuk Instagram.',
        status: 'Menunggu ditinjau',
        createdAt: now,
      },
    ],
  };
}

function migrateExistingStore(parsed: Partial<StoreData>): StoreData {
  const now = new Date().toISOString();
  const base = createInitialStore();
  let changed = false;

  const mergedNextIds = {
    ...base.nextIds,
    ...(parsed.nextIds || {}),
  };

  if (!Array.isArray(parsed.faqs)) {
    parsed.faqs = createDefaultFaqs(now);
    mergedNextIds.faq = parsed.faqs.length + 1;
    changed = true;
  }
  if (!parsed.aboutContent) {
    parsed.aboutContent = createDefaultAbout(now);
    changed = true;
  }
  if (!Array.isArray(parsed.deliverables)) {
    parsed.deliverables = [];
    mergedNextIds.deliverable = 1;
    changed = true;
  }

  // Normalize legacy casing on existing orders safely without deleting anything
  const orders = (Array.isArray(parsed.orders) ? parsed.orders : base.orders).map((o) => {
    if (o.status === 'Menunggu konfirmasi') {
      changed = true;
      return { ...o, status: 'Menunggu Konfirmasi' as OrderStatus };
    }
    if (o.status === 'Sedang ditinjau') {
      changed = true;
      return { ...o, status: 'Sedang Ditinjau' as OrderStatus };
    }
    return o;
  });

  const result: StoreData = {
    nextIds: mergedNextIds,
    users: Array.isArray(parsed.users) ? parsed.users : base.users,
    services: Array.isArray(parsed.services) ? parsed.services : base.services,
    packages: Array.isArray(parsed.packages) ? parsed.packages : base.packages,
    portfolios: Array.isArray(parsed.portfolios) ? parsed.portfolios : base.portfolios,
    faqs: parsed.faqs,
    aboutContent: parsed.aboutContent,
    deliverables: parsed.deliverables,
    categories: Array.isArray(parsed.categories) ? parsed.categories : base.categories,
    articles: Array.isArray(parsed.articles) ? parsed.articles : base.articles,
    orders,
    consultations: Array.isArray(parsed.consultations) ? parsed.consultations : base.consultations,
  };

  if (changed) {
    saveStore(result);
  }
  return result;
}

function loadStore(): StoreData {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.packages)) {
        return migrateExistingStore(parsed);
      }
    }
    if (IS_VERCEL && fs.existsSync(BUNDLED_DB_FILE)) {
      const raw = fs.readFileSync(BUNDLED_DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.packages)) {
        const migrated = migrateExistingStore(parsed);
        saveStore(migrated);
        return migrated;
      }
    }
  } catch (err) {
    console.warn('Gagal memuat db.json, menggunakan data awal:', err);
  }
  const initial = createInitialStore();
  saveStore(initial);
  return initial;
}

export function saveStore(data: StoreData = store): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Gagal menyimpan db.json:', err);
  }
}

export const store: StoreData = loadStore();

export function formatRupiah(amount: number): string {
  return Number(amount || 0)
    .toFixed(0)
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateId(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const day = String(d.getDate()).padStart(2, '0');
  const mon = months[d.getMonth()];
  const yr = d.getFullYear();
  if (!withTime) return `${day} ${mon} ${yr}`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${mon} ${yr}, ${hh}:${mm}`;
}

export function slugify(text: string): string {
  return (
    String(text || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'item'
  );
}

export function generateReference(prefix: 'SOC' | 'CON'): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function sanitizeArticleHtml(htmlInput: string): string {
  let cleaned = String(htmlInput || '');
  cleaned = cleaned.replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  cleaned = cleaned.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  cleaned = cleaned.replace(/javascript:/gi, '');
  return cleaned.trim();
}

export function getSafeNextUrl(nextRaw: unknown, fallback = '/'): string {
  const val = typeof nextRaw === 'string' ? nextRaw.trim() : '';
  if (!val) return fallback;
  if (val.startsWith('/') && !val.startsWith('//')) {
    return val;
  }
  return fallback;
}
