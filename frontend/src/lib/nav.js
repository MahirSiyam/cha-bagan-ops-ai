import {
  Activity,
  AlertTriangle,
  ClipboardCheck,
  FileSearch,
  Gauge,
  History,
  LayoutDashboard,
  Network,
  Settings,
  ShieldAlert,
  Siren,
  FlaskConical,
  Radio,
  Wrench,
} from 'lucide-react';

/** @typedef {{ to: string, label: string, icon: import('lucide-react').LucideIcon, section: string }} NavItem */

/** @type {NavItem[]} */
export const NAV_ITEMS = [
  { section: 'Command', to: '/', label: 'Overview', icon: LayoutDashboard },
  {
    section: 'Command',
    to: '/monitoring',
    label: 'Error Monitoring',
    icon: AlertTriangle,
  },
  { section: 'Command', to: '/mesh', label: 'Service Mesh', icon: Network },
  { section: 'Command', to: '/slo', label: 'SLO & Error Budget', icon: Gauge },
  { section: 'Command', to: '/incidents', label: 'Incidents', icon: Siren },
  {
    section: 'Investigate',
    to: '/evidence',
    label: 'Evidence Explorer',
    icon: FileSearch,
  },
  {
    section: 'Investigate',
    to: '/remediation',
    label: 'Remediation Center',
    icon: Wrench,
  },
  {
    section: 'Investigate',
    to: '/review',
    label: 'Human Review',
    icon: ClipboardCheck,
  },
  {
    section: 'Investigate',
    to: '/verification',
    label: 'Recovery Verification',
    icon: ShieldAlert,
  },
  {
    section: 'Investigate',
    to: '/audit',
    label: 'Audit History',
    icon: History,
  },
  {
    section: 'Lab',
    to: '/simulation',
    label: 'Simulation Lab',
    icon: FlaskConical,
  },
  { section: 'Lab', to: '/settings', label: 'Settings', icon: Settings },
  {
    section: 'Lab',
    to: '/telemetry-health',
    label: 'Telemetry Health',
    icon: Radio,
  },
  { section: 'Lab', to: '/health', label: 'Platform Health', icon: Activity },
];

/** Primary destinations for mobile bottom strip. */
export const MOBILE_PRIMARY = ['/', '/incidents', '/slo', '/telemetry-health'];

/**
 * @returns {Array<{ section: string, items: NavItem[] }>}
 */
export function navSections() {
  /** @type {Map<string, NavItem[]>} */
  const map = new Map();
  for (const item of NAV_ITEMS) {
    const list = map.get(item.section) ?? [];
    list.push(item);
    map.set(item.section, list);
  }
  return [...map.entries()].map(([section, items]) => ({ section, items }));
}

/**
 * @returns {NavItem[]}
 */
export function mobilePrimaryItems() {
  return MOBILE_PRIMARY.map((to) => NAV_ITEMS.find((item) => item.to === to)).filter(Boolean);
}
