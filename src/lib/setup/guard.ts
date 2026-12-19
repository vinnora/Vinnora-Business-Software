/** Permission checks for Settings actions. Server-only. */
import { hasSystemPermission, isDeveloper, requireUser } from '@/lib/auth/current';

export class SetupError extends Error {}

/** The current user, if they may customise the application (user controls: look and layout, labels). */
export async function requireCustomize() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication')) throw new SetupError('You need the "Customise Application" permission to change this.');
  return cu;
}

/** The current user, if they are a developer who may customise the application (developer controls). */
export async function requireDeveloper() {
  const cu = await requireCustomize();
  if (!isDeveloper(cu)) throw new SetupError('Only Vinnora developers can change this.');
  return cu;
}

/** camelCase api name from a label, with the custom prefix. "Vehicle Number" → c_vehicleNumber */
export function customFieldApiName(label: string) {
  const words = label
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const camel = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  return `c_${/^[0-9]/.test(camel) ? `f${camel}` : camel}`.slice(0, 60);
}

/** PascalCase api name for a custom object. "Site Survey" → c_SiteSurvey */
export function customObjectApiName(label: string) {
  const words = label
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const pascal = words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  return `c_${/^[0-9]/.test(pascal) ? `O${pascal}` : pascal}`.slice(0, 60);
}

export const API_NAME_RE = /^c_[A-Za-z][A-Za-z0-9]{0,57}$/;
