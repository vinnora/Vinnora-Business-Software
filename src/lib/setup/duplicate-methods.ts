/** How a duplicate rule compares a field, in words. Client-safe. */
import type { DuplicateMatch } from '@/lib/db/schema';

export const MATCH_METHOD_LABELS: Record<DuplicateMatch['method'], { label: string; hint: string }> = {
  exact: { label: 'Exactly the same', hint: 'Same text, ignoring capitals' },
  fuzzy: { label: 'Similar', hint: 'Ignores spaces, punctuation and words like Pvt Ltd' },
  phone: { label: 'Same mobile number', hint: 'Compares the last 10 digits' },
  email: { label: 'Same email', hint: 'Ignoring capitals' },
};
