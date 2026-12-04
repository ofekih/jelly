import type { RestaurantEntry, SpotCategory } from '../types';

export const REVIEW_MAX_LENGTH = 2000;

/** The review doc key for a spot, or null when it can't have public reviews (manual spots). */
export function reviewKey(placeId: string | undefined, category: SpotCategory | undefined): string | null {
  if (!placeId || !category || placeId.startsWith('manual_') || placeId.includes('/')) return null;
  return `${placeId}__${category}`;
}

/**
 * The key for one of your own entries, only when the entry lives at that key too (the rules
 * check `users/{uid}/restaurants/{key}` exists).
 */
export function reviewKeyForEntry(entry: Pick<RestaurantEntry, 'id' | 'placeId' | 'category'>): string | null {
  const key = reviewKey(entry.placeId, entry.category);
  return key && key === entry.id ? key : null;
}

/** Trims, and rejects empty or over-long text. */
export function cleanReviewText(text: string): string | null {
  const clean = text.trim();
  return clean.length >= 1 && clean.length <= REVIEW_MAX_LENGTH ? clean : null;
}
