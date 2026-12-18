/**
 * What the files attached to a record are, for objects that keep named documents: a vehicle's RC,
 * insurance, FC and permit, a driver's photo and licence, the bill of a fuel fill. The Files tab of
 * these objects asks which document is being attached and shows what is still missing. Client-safe.
 */
export const OTHER_DOCUMENT = 'Other';

/** Documents by object, the ones every record should have first. */
export const DOCUMENT_KINDS: Record<string, { kinds: string[]; /** How many of the first kinds are expected on every record. */ expected: number }> = {
  Vehicle: { kinds: ['RC', 'Insurance', 'FC', 'Permit', 'Road Tax', 'PUC', 'Photo', OTHER_DOCUMENT], expected: 4 },
  Employee: { kinds: ['Photo', 'Licence', 'ID Proof', 'Address Proof', OTHER_DOCUMENT], expected: 2 },
  VehicleLog: { kinds: ['Bill', OTHER_DOCUMENT], expected: 1 },
  WorkshopJob: { kinds: ['Bill', 'Estimate', OTHER_DOCUMENT], expected: 0 },
  FleetContract: { kinds: ['Policy / Agreement', OTHER_DOCUMENT], expected: 0 },
};

/** A label as stored: one of the object's kinds, else none. */
export function cleanFileLabel(object: string, label: unknown): string | null {
  const kinds = DOCUMENT_KINDS[object]?.kinds ?? [];
  return typeof label === 'string' && kinds.includes(label) && label !== OTHER_DOCUMENT ? label : null;
}
