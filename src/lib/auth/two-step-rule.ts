/** Who is asked to use a code as well as a password. */

/** Vinnora's own workspace and its sandboxes. */
export function isDeveloperOrg(org: { id: string; parentOrgId: string | null }): boolean {
  const dev = process.env.VINNORA_DEVELOPER_ORG_ID?.trim();
  return Boolean(dev) && (org.id === dev || org.parentOrgId === dev);
}

/**
 * Administrators (they can change the setup, users or profiles) and everyone at Vinnora: asked at each
 * sign-in until it is set up, which they may skip. Once it is on, they can't turn it off.
 */
export function twoStepRequired(permissions: Record<string, boolean> | null | undefined, org: { id: string; parentOrgId: string | null }): boolean {
  return isDeveloperOrg(org) || ['customizeApplication', 'manageUsers', 'manageProfiles'].some((k) => permissions?.[k]);
}
