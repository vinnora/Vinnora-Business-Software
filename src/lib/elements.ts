/**
 * The five elements (Pancha Mahabhuta). Each cloud takes one element's personality and colours;
 * Settings and shared pages use the neutral "core" theme.
 */
export type ElementKey = 'agni' | 'jal' | 'vayu' | 'prithvi' | 'akash' | 'core';

export interface ElementTheme {
  key: ElementKey;
  /** Element name (Sanskrit) and English meaning. */
  name: string;
  meaning: string;
  /** Cloud this element powers. */
  cloud: string;
  tagline: string;
  /** Main brand colour, darker shade for text/headers, light tint for backgrounds. */
  primary: string;
  dark: string;
  tint: string;
  /** Header / launcher gradient. */
  gradient: string;
}

export const ELEMENTS: Record<ElementKey, ElementTheme> = {
  agni: {
    key: 'agni',
    name: 'Agni',
    meaning: 'Fire',
    cloud: 'Sales',
    tagline: 'Ignite every enquiry into a closed deal.',
    primary: '#E4572E',
    dark: '#8C1C13',
    tint: '#FFF1EB',
    gradient: 'linear-gradient(135deg, #8C1C13 0%, #E4572E 55%, #F7A23B 100%)',
  },
  jal: {
    key: 'jal',
    name: 'Jal',
    meaning: 'Water',
    cloud: 'Service',
    tagline: 'Calm, flowing support that keeps customers for life.',
    primary: '#0A7BC2',
    dark: '#073B66',
    tint: '#EAF6FD',
    gradient: 'linear-gradient(135deg, #073B66 0%, #0A7BC2 55%, #38BDF8 100%)',
  },
  vayu: {
    key: 'vayu',
    name: 'Vayu',
    meaning: 'Air',
    cloud: 'Marketing',
    tagline: 'Carry your message to every corner of the market.',
    primary: '#0F9F8F',
    dark: '#0B4F4A',
    tint: '#E8FAF6',
    gradient: 'linear-gradient(135deg, #0B4F4A 0%, #0F9F8F 55%, #7EE0C8 100%)',
  },
  prithvi: {
    key: 'prithvi',
    name: 'Prithvi',
    meaning: 'Earth',
    cloud: 'Manufacturing',
    tagline: 'Solid ground for production, materials and delivery.',
    primary: '#8A6A2F',
    dark: '#4A3517',
    tint: '#F7F1E4',
    gradient: 'linear-gradient(135deg, #4A3517 0%, #8A6A2F 55%, #B8A04A 100%)',
  },
  akash: {
    key: 'akash',
    name: 'Akash',
    meaning: 'Sky',
    cloud: 'Commerce',
    tagline: 'An open, limitless storefront for every buyer.',
    primary: '#5B4FD6',
    dark: '#271F6B',
    tint: '#F0EEFE',
    gradient: 'linear-gradient(135deg, #271F6B 0%, #5B4FD6 55%, #A79BFF 100%)',
  },
  core: {
    key: 'core',
    name: 'Core',
    meaning: 'Platform',
    cloud: 'Settings',
    tagline: 'One platform holding the five elements together.',
    primary: '#334155',
    dark: '#0F172A',
    tint: '#F1F5F9',
    gradient: 'linear-gradient(135deg, #0F172A 0%, #334155 60%, #64748B 100%)',
  },
};

export const CLOUD_ELEMENTS: ElementKey[] = ['agni', 'jal', 'vayu', 'prithvi', 'akash'];

export function elementOf(key: string | null | undefined): ElementTheme {
  return ELEMENTS[(key as ElementKey) in ELEMENTS ? (key as ElementKey) : 'core'];
}

/** CSS variables for a themed subtree. */
export function elementVars(key: string | null | undefined): React.CSSProperties {
  const t = elementOf(key);
  return {
    '--el-primary': t.primary,
    '--el-dark': t.dark,
    '--el-tint': t.tint,
    '--el-gradient': t.gradient,
  } as React.CSSProperties;
}
