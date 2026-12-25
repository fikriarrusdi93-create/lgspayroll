/**
 * Sistem Tema Tampilan Aplikasi — LGS GRAFIS
 * Dapat diubah langsung oleh Admin (tersimpan lokal & sinkron ke Supabase Cloud untuk semua perangkat).
 */

export const THEME_STORAGE_KEY = 'lgs_app_theme_v1';
export const DEFAULT_THEME_ID = 'ocean-emerald';

export const APP_THEMES = [
  {
    id: 'ocean-emerald',
    name: 'Ocean Emerald',
    badge: 'Bawaan',
    tagline: 'Biru Laut & Hijau Zamrud',
    description: 'Tema signature LGS GRAFIS yang segar, bersih, dan seimbang untuk operasional harian.',
    isDark: false,
    themeColor: '#0b6e75',
    preview: {
      sidebar: '#063348',
      bg: '#eef7f6',
      surface: '#ffffff',
      primary: '#0284c7',
      accent: '#059669'
    }
  },
  {
    id: 'royal-indigo',
    name: 'Royal Indigo',
    badge: 'Korporat',
    tagline: 'Biru Indigo & Violet Modern',
    description: 'Nuansa dashboard SaaS finansial & payroll modern yang tegas, rapi, dan profesional.',
    isDark: false,
    themeColor: '#3730a3',
    preview: {
      sidebar: '#1e1b4b',
      bg: '#f3f4fb',
      surface: '#ffffff',
      primary: '#4f46e5',
      accent: '#7c3aed'
    }
  },
  {
    id: 'midnight-pro',
    name: 'Midnight Dark',
    badge: 'Mode Gelap',
    tagline: 'Gelap Elegan & Nyaman di Mata',
    description: 'Mode gelap penuh dengan kontras tinggi — ideal untuk pantauan malam & studio live.',
    isDark: true,
    themeColor: '#0f172a',
    preview: {
      sidebar: '#090f1d',
      bg: '#0b1220',
      surface: '#131d31',
      primary: '#38bdf8',
      accent: '#34d399'
    }
  },
  {
    id: 'cmyk-studio',
    name: 'Studio Grafis',
    badge: 'Kreatif',
    tagline: 'Plum, Magenta & Emas Hangat',
    description: 'Terinspirasi dari dunia percetakan & desain grafis kreatif dengan aksen cerah penuh energi.',
    isDark: false,
    themeColor: '#9f1239',
    preview: {
      sidebar: '#2a162e',
      bg: '#fdf6f7',
      surface: '#ffffff',
      primary: '#e11d48',
      accent: '#f59e0b'
    }
  },
  {
    id: 'forest-gold',
    name: 'Forest Gold',
    badge: 'Eksekutif',
    tagline: 'Hijau Pinus & Aksen Emas',
    description: 'Tampilan hangat bergaya eksekutif finansial yang tenang untuk manajemen kas & gaji.',
    isDark: false,
    themeColor: '#14532d',
    preview: {
      sidebar: '#0c2b20',
      bg: '#f3f7f4',
      surface: '#ffffff',
      primary: '#15803d',
      accent: '#d97706'
    }
  },
  {
    id: 'executive-slate',
    name: 'Executive Slate',
    badge: 'Minimalis',
    tagline: 'Grafit Monokrom & Biru Klasik',
    description: 'Desain minimalis bersih bebas distraksi dengan fokus tinggi pada angka, tabel, dan laporan.',
    isDark: false,
    themeColor: '#1e293b',
    preview: {
      sidebar: '#111827',
      bg: '#f5f7fa',
      surface: '#ffffff',
      primary: '#2563eb',
      accent: '#475569'
    }
  }
];

export function getThemeById(themeId) {
  return APP_THEMES.find((t) => t.id === themeId) || APP_THEMES[0];
}

export function getSavedLocalTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && APP_THEMES.some((t) => t.id === saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_THEME_ID;
}

export function getActiveThemeId() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr && APP_THEMES.some((t) => t.id === attr)) return attr;
  return getSavedLocalTheme();
}

export function applyAppTheme(themeId, { persistLocal = true } = {}) {
  const theme = getThemeById(themeId);
  document.documentElement.setAttribute('data-theme', theme.id);

  // Perbarui warna status bar mobile PWA (Android & iOS Safari)
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme.themeColor);
  }

  if (persistLocal) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme.id);
    } catch {
      // ignore storage errors
    }
  }

  return theme;
}
