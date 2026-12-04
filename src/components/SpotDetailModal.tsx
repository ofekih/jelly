import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Calendar,
  Check,
  ExternalLink,
  Lock,
  MapPin,
  Pencil,
  ArrowRightLeft,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { ShareIcon } from './PlatformIcons';
import { YourRankings } from './YourRankings';
import {
  CATEGORY_EMOJI,
  CATEGORY_GROUP,
  CATEGORY_LABEL,
  FriendSpotMatch,
  PriceRange,
  RankedHistoryEvent,
  RestaurantEntry,
  SpotCategory,
} from '../types';
import { SpotSocialMetrics } from '../lib/friendsService';
import { GROUP_COPY, showsPrice, spotPrice, wantLabel } from '../lib/groups';
import { priceParts } from '../lib/itemPrices';
import { usePrices } from '../lib/usePrices';
import { priceTierLabel } from '../lib/price';
import { CloseButton, Sheet } from './Sheet';
import { ScoreBadge } from './ScoreBadge';
import { PosterThumb } from './PosterThumb';
import { gameFacts, hasSquareCover, posterUrl, spotLink, spotPlaceLabel } from '../lib/media';

function formatRankedDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

interface SpotDetailModalProps {
  restaurant: RestaurantEntry | null;
  readOnly?: boolean;
  friendOwnerName?: string;
  friendMatches?: FriendSpotMatch[];
  socialMetrics?: SpotSocialMetrics | null;
  isBookmarkedInMyList?: boolean;
  onSaveFromFriendToBookmark?: (restaurant: RestaurantEntry) => void;
  /** On someone else's list: your own entry for the same spot in the same list, if you've ranked it */
  myEntry?: RestaurantEntry | null;
  /** On someone else's list: rank their spot in your own list ("Been here – rank it") */
  onRankForMe?: (restaurant: RestaurantEntry) => void;
  onClose: () => void;
  /** All your rankings of this spot (one per list), shown as "Your ranking(s)"; tapping one switches the sheet to it */
  myRankings?: RestaurantEntry[];
  onSelectRanking?: (entry: RestaurantEntry) => void;
  onReRank: (restaurant: RestaurantEntry) => void;
  /** Lists in the same group that don't hold the spot yet: it can be moved there or ranked there as well */
  otherLists?: SpotCategory[];
  /** Ranks the spot in another list as well, leaving this ranking as it is */
  onAddToList?: (restaurant: RestaurantEntry, category: SpotCategory) => void;
  /** Moves the spot to another list, keeping its gut rating, notes and history; then side-by-side there */
  onMove?: (restaurant: RestaurantEntry, category: SpotCategory) => void;
  /** Opens with the "Move to" list picker already expanded (from the right-click menu) */
  startMoving?: boolean;
  onSaveEdits: (
    id: string,
    updates: {
      cuisines: string[];
      priceLevel?: number;
      priceRange?: PriceRange;
      notes?: string;
      privateNotes?: string;
    }
  ) => void;
  onDelete: (id: string) => void;
  /** Public reviews of the spot (`PlaceReviews`), rendered by App with the viewer's context */
  renderReviews?: (placeId: string | undefined, category: SpotCategory, spotName?: string) => React.ReactNode;
}

export const SpotDetailModal: React.FC<SpotDetailModalProps> = ({
  restaurant,
  readOnly = false,
  friendOwnerName,
  friendMatches = [],
  socialMetrics = null,
  isBookmarkedInMyList = false,
  onSaveFromFriendToBookmark,
  myEntry = null,
  onRankForMe,
  onClose,
  myRankings = [],
  onSelectRanking,
  onReRank,
  otherLists = [],
  onAddToList,
  onMove,
  startMoving = false,
  onSaveEdits,
  onDelete,
  renderReviews,
}) => {
  const [isEditMode, setIsEditMode] = useState(false);
  const [isMoving, setIsMoving] = useState(false);
  const [isEditingNoteInline, setIsEditingNoteInline] = useState(false);
  const [isEditingPrivateNoteInline, setIsEditingPrivateNoteInline] = useState(false);
  const [cuisines, setCuisines] = useState<string[]>([]);
  const [priceLevel, setPriceLevel] = useState<number | undefined>(undefined);
  const [notes, setNotes] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [copiedSpotShare, setCopiedSpotShare] = useState(false);

  const priceOf = usePrices([restaurant?.placeId]);
  const itemPrice = priceOf(restaurant?.placeId);

  const restaurantId = restaurant?.id;
  useEffect(() => {
    setIsMoving(startMoving);
  }, [restaurantId, startMoving]);

  useEffect(() => {
    if (!restaurant) return;
    setIsEditMode(false);
    setIsEditingNoteInline(false);
    setIsEditingPrivateNoteInline(false);
    setCuisines(restaurant.cuisines || []);
    setPriceLevel(restaurant.priceLevel);
    setNotes(restaurant.notes || '');
    setPrivateNotes(restaurant.privateNotes || '');
    setCopiedSpotShare(false);
  }, [restaurant]);

  if (!restaurant) return null;

  const copy = GROUP_COPY[CATEGORY_GROUP[restaurant.category]];
  const price = spotPrice(restaurant, restaurant.category);
  const link = spotLink(restaurant);

  const toggleCuisine = (c: string) => {
    setCuisines((prev) => (prev.includes(c) ? prev.filter((item) => item !== c) : [...prev, c]));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveEdits(restaurant.id, {
      cuisines,
      priceLevel,
      // Google's range only stays with the tier it came with: a hand-picked tier drops it
      priceRange: priceLevel === restaurant.priceLevel ? restaurant.priceRange : undefined,
      notes: notes.trim() || undefined,
      privateNotes: privateNotes.trim() || undefined,
    });
    setIsEditMode(false);
    onClose();
  };

  const saveNotePatch = (patch: { notes?: string; privateNotes?: string }) => {
    onSaveEdits(restaurant.id, {
      cuisines: restaurant.cuisines || [],
      priceLevel: restaurant.priceLevel,
      priceRange: restaurant.priceRange,
      notes: 'notes' in patch ? patch.notes : restaurant.notes,
      privateNotes: 'privateNotes' in patch ? patch.privateNotes : restaurant.privateNotes,
    });
  };

  const handleSaveInlineNote = () => {
    saveNotePatch({ notes: notes.trim() || undefined });
    setIsEditingNoteInline(false);
  };

  const handleSaveInlinePrivateNote = () => {
    saveNotePatch({ privateNotes: privateNotes.trim() || undefined });
    setIsEditingPrivateNoteInline(false);
  };

  const handleShareSpot = async () => {
    const shareTitle = `${restaurant.name} on jelly`;
    const sub = [
      CATEGORY_LABEL[restaurant.category],
      restaurant.cuisines[0] || restaurant.primaryTypeDisplay,
      spotPlaceLabel(restaurant),
    ]
      .filter(Boolean)
      .join(' · ');
    const shareText = `${restaurant.name} (${restaurant.magicScore.toFixed(1)}/10)${
      sub ? ` – ${sub}` : ''
    }${restaurant.notes ? `\n"${restaurant.notes}"` : ''}`;
    const shareUrl = restaurant.media ? link.href : restaurant.googleMapsUri || window.location.origin;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      setCopiedSpotShare(true);
      setTimeout(() => setCopiedSpotShare(false), 2200);
    } catch {
      // Ignore
    }
  };

  const allCuisineOptions = Array.from(new Set([...cuisines, ...copy.tagOptions]));

  // Build chronological ranking history (newest first)
  const historyEvents: RankedHistoryEvent[] =
    restaurant.rankedHistory && restaurant.rankedHistory.length > 0
      ? [...restaurant.rankedHistory].sort((a, b) => b.timestamp - a.timestamp)
      : [
          {
            timestamp: restaurant.updatedAt || restaurant.createdAt,
            initialRating: restaurant.initialRating,
            magicScore: restaurant.magicScore,
          },
        ];

  return (
    <Sheet onClose={onClose} maxWidthClassName="max-w-md" maxHeightClassName="max-h-[88vh]">
      {(scrollContainerRef) => (
        <>
          <div className="px-5 pt-3 sm:pt-5 pb-4 flex items-start justify-between gap-3 touch-none select-none">
            {restaurant.media && (
              <PosterThumb src={posterUrl(restaurant.media, 154)} square={hasSquareCover(restaurant.placeId)} className="w-14 h-[84px] shadow-sm" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                <span>
                  #{restaurant.rankIndex + 1} in{' '}
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {CATEGORY_LABEL[restaurant.category]}
                  </span>
                </span>
              </div>
              <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-0.5 leading-snug">
                {restaurant.name}
              </h2>
              {restaurant.formattedAddress && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 flex items-center gap-1">
                  {!restaurant.media && <MapPin className="w-3.5 h-3.5 shrink-0" />}
                  <span className="truncate">{restaurant.formattedAddress}</span>
                </p>
              )}
              {gameFacts(restaurant.media) && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">{gameFacts(restaurant.media)}</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <ScoreBadge score={restaurant.magicScore} size="md" />
              <CloseButton onClick={onClose} className="" iconClassName="w-5 h-5" />
            </div>
          </div>

          {!isEditMode ? (
            <div ref={scrollContainerRef} className="px-5 pb-6 space-y-4 overflow-y-auto">
              {/* Subtle Metadata Row */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                {price && (
                  <span
                    className="px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 font-semibold text-zinc-700 dark:text-zinc-300"
                    title={restaurant.priceRange ? 'Typical spend per person, from Google' : undefined}
                  >
                    {price}
                  </span>
                )}
                {priceParts(itemPrice).map(({ label, text }) => (
                  <span
                    key={label}
                    className="px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 font-semibold text-zinc-700 dark:text-zinc-300"
                    title={
                      label === 'New'
                        ? itemPrice?.source === 'steam'
                          ? 'Current price on Steam'
                          : itemPrice?.source === 'google_books'
                          ? 'Ebook price on Google Play Books'
                          : 'Retail price on Amazon'
                        : 'Typical price of used copies on BoardGameGeek Marketplace'
                    }
                  >
                    {label} {text}
                  </span>
                ))}
                {restaurant.cuisines.map((c) => (
                  <span
                    key={c}
                    className="px-2.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    {c}
                  </span>
                ))}
                {restaurant.initialRating !== undefined && (
                  <span className="px-2.5 py-1 rounded-lg bg-zinc-100/70 dark:bg-zinc-800/60 text-zinc-400 dark:text-zinc-500">
                    Gut {Number(restaurant.initialRating).toFixed(1)}/10
                  </span>
                )}
              </div>

              {/* Ranking Date / History Section */}
              <div className="rounded-xl bg-zinc-50 dark:bg-zinc-800/50 px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Calendar className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span>
                      {historyEvents.length > 1 ? 'Last ranked' : 'Ranked'}{' '}
                      {formatRankedDate(historyEvents[0].timestamp)}
                    </span>
                  </span>
                  {historyEvents.length > 1 && (
                    <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                      Ranked {historyEvents.length} times
                    </span>
                  )}
                </div>

                {historyEvents.length > 1 && (
                  <div className="pt-1 border-t border-zinc-200/60 dark:border-zinc-700/60 space-y-1">
                    {historyEvents.map((ev, idx) => (
                      <div
                        key={`${ev.timestamp}_${idx}`}
                        className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400"
                      >
                        <span>{formatRankedDate(ev.timestamp)}</span>
                        <span>{ev.initialRating !== undefined ? `Gut ${Number(ev.initialRating).toFixed(1)}/10` : 'No gut rating'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* List Note + Private Note Sections (inline editable for your own spots) */}
              {!readOnly ? (
                <div className="space-y-2.5">
                  {!restaurant.notes &&
                  !restaurant.privateNotes &&
                  !isEditingNoteInline &&
                  !isEditingPrivateNoteInline ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setIsEditingNoteInline(true)}
                        className="py-2.5 px-3 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 text-left flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Add list note</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingPrivateNoteInline(true)}
                        className="py-2.5 px-3 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 hover:border-amber-300/80 dark:hover:border-amber-800/70 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 text-left flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Add private note</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {isEditingNoteInline ? (
                        <div className="space-y-2 rounded-2xl bg-zinc-50 dark:bg-zinc-800/60 p-3 border border-zinc-200/80 dark:border-zinc-700">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center justify-between gap-2">
                            <span>List Note</span>
                            <span className="text-[11px] font-medium normal-case tracking-normal text-zinc-400">
                              Visible to friends
                            </span>
                          </label>
                          <textarea
                            rows={4}
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder={copy.notePlaceholder}
                            autoFocus
                            className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 leading-relaxed resize-y min-h-[96px] focus:outline-none focus:border-emerald-500"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setNotes(restaurant.notes || '');
                                setIsEditingNoteInline(false);
                              }}
                              className="px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveInlineNote}
                              className="px-4 py-2 rounded-xl bg-zinc-900 dark:bg-emerald-500 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
                            >
                              Save note
                            </button>
                          </div>
                        </div>
                      ) : restaurant.notes ? (
                        <button
                          type="button"
                          onClick={() => setIsEditingNoteInline(true)}
                          className="w-full text-left group rounded-xl bg-zinc-50 dark:bg-zinc-800/50 hover:bg-zinc-100/80 dark:hover:bg-zinc-800 p-3.5 transition-colors space-y-1 cursor-pointer"
                          title="Click to edit list note"
                        >
                          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                            <span className="flex items-center gap-1">
                              <span>List Note</span>
                              <span className="font-medium normal-case tracking-normal text-zinc-400/90">
                                · Friends
                              </span>
                            </span>
                            <span className="opacity-55 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <Pencil className="w-2.5 h-2.5" />
                              <span className="hidden sm:inline">Edit</span>
                            </span>
                          </div>
                          <p className="text-xs text-zinc-700 dark:text-zinc-200 whitespace-pre-wrap leading-relaxed">
                            {restaurant.notes}
                          </p>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsEditingNoteInline(true)}
                          className="w-full py-2.5 px-3.5 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 text-left flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5 shrink-0" />
                          <span>Add list note (visible to friends)</span>
                        </button>
                      )}

                      {isEditingPrivateNoteInline ? (
                        <div className="space-y-2 rounded-2xl bg-amber-50/40 dark:bg-amber-950/20 p-3 border border-amber-200/60 dark:border-amber-800/40">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/85 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>Private Note</span>
                            </span>
                            <span className="text-[11px] font-medium normal-case tracking-normal text-amber-700/75 dark:text-amber-300/75">
                              Only you
                            </span>
                          </label>
                          <textarea
                            rows={3}
                            value={privateNotes}
                            onChange={(e) => setPrivateNotes(e.target.value)}
                            placeholder="Just for you—never shared with friends"
                            autoFocus
                            className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 leading-relaxed resize-y min-h-[84px] focus:outline-none focus:border-amber-400"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setPrivateNotes(restaurant.privateNotes || '');
                                setIsEditingPrivateNoteInline(false);
                              }}
                              className="px-3.5 py-2 rounded-xl text-xs font-medium text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveInlinePrivateNote}
                              className="px-4 py-2 rounded-xl bg-zinc-900 dark:bg-emerald-500 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
                            >
                              Save note
                            </button>
                          </div>
                        </div>
                      ) : restaurant.privateNotes ? (
                        <button
                          type="button"
                          onClick={() => setIsEditingPrivateNoteInline(true)}
                          className="w-full text-left group rounded-xl bg-amber-50/45 dark:bg-amber-950/20 hover:bg-amber-50/80 dark:hover:bg-amber-950/30 border border-amber-200/60 dark:border-amber-800/40 p-3.5 transition-colors space-y-1 cursor-pointer"
                          title="Click to edit private note"
                        >
                          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/85">
                            <span className="flex items-center gap-1">
                              <Lock className="w-2.5 h-2.5 shrink-0 mr-0.5" />
                              <span>Private Note</span>
                              <span className="font-medium normal-case tracking-normal text-amber-700/75 dark:text-amber-300/75">
                                · Only you
                              </span>
                            </span>
                            <span className="opacity-55 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center gap-1 text-amber-700 dark:text-amber-300">
                              <Pencil className="w-2.5 h-2.5" />
                              <span className="hidden sm:inline">Edit</span>
                            </span>
                          </div>
                          <p className="text-xs text-zinc-700 dark:text-zinc-200 whitespace-pre-wrap leading-relaxed">
                            {restaurant.privateNotes}
                          </p>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsEditingPrivateNoteInline(true)}
                          className="w-full py-2 px-3.5 rounded-xl border border-dashed border-zinc-200/90 dark:border-zinc-800 hover:border-amber-300/80 dark:hover:border-amber-800/70 text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 text-left flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>Add private note (only you)</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              ) : (
                restaurant.notes && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-800/50 p-3.5 rounded-xl whitespace-pre-wrap leading-relaxed">
                    {restaurant.notes}
                  </p>
                )
              )}

              {/* Community Averages & Personalized Taste Prediction */}
              {socialMetrics &&
                (socialMetrics.friendsAvg !== null ||
                  socialMetrics.communityAvg !== null ||
                  socialMetrics.predictedScore !== null) && (
                  <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 p-3.5 space-y-2.5 bg-zinc-50/50 dark:bg-zinc-800/30">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-xl bg-white dark:bg-zinc-900/90 border border-zinc-200/60 dark:border-zinc-800 p-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          Friends Avg
                        </div>
                        <div className="text-sm font-extrabold text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                          {socialMetrics.friendsAvg !== null
                            ? socialMetrics.friendsAvg.toFixed(1)
                            : '—'}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {socialMetrics.friendsCount > 0
                            ? `${socialMetrics.friendsCount} ${
                                socialMetrics.friendsCount === 1 ? 'friend' : 'friends'
                              }`
                            : 'None yet'}
                        </div>
                      </div>

                      <div className="rounded-xl bg-white dark:bg-zinc-900/90 border border-zinc-200/60 dark:border-zinc-800 p-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                          jelly Avg
                        </div>
                        <div className="text-sm font-extrabold text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                          {socialMetrics.communityAvg !== null
                            ? socialMetrics.communityAvg.toFixed(1)
                            : '—'}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {socialMetrics.communityCount > 0
                            ? `${socialMetrics.communityCount} ${
                                socialMetrics.communityCount === 1 ? 'user' : 'users'
                              }`
                            : 'None yet'}
                        </div>
                      </div>

                      {/* On someone else's list, a spot you've ranked shows your real score, not a guess */}
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                          {myEntry ? 'You' : 'For You'}
                        </div>
                        <div className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5 tabular-nums">
                          {myEntry
                            ? myEntry.magicScore.toFixed(1)
                            : socialMetrics.predictedScore !== null
                              ? `~${socialMetrics.predictedScore.toFixed(1)}`
                              : '—'}
                        </div>
                        <div className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80">
                          {myEntry ? 'Your score' : 'Predicted'}
                        </div>
                      </div>
                    </div>

                    {!myEntry && socialMetrics.predictionBasis && socialMetrics.predictedScore !== null && (
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 text-center">
                        {socialMetrics.predictionBasis}
                      </div>
                    )}
                  </div>
                )}

              {/* Friends Who Ranked or Saved This Spot */}
              {friendMatches.length > 0 && (
                <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Friends ({friendMatches.length})</span>
                    </div>
                    {socialMetrics?.friendsAvg !== null && socialMetrics?.friendsAvg !== undefined && (
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        Avg {socialMetrics.friendsAvg.toFixed(1)}
                      </span>
                    )}
                  </div>
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {friendMatches.map((fm) => (
                      <div key={fm.friendUid} className="py-2 first:pt-0 last:pb-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-6 h-6 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                              {fm.friendName.slice(0, 1).toUpperCase()}
                            </div>
                            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                              {fm.friendName}
                            </span>
                            <span className="text-[11px] text-zinc-400">
                              {fm.status === 'ranked' && fm.rankIndex !== undefined
                                ? `#${fm.rankIndex + 1} in ${CATEGORY_LABEL[fm.category]}`
                                : `${wantLabel(fm.category)} · ${CATEGORY_LABEL[fm.category]}`}
                            </span>
                          </div>

                          {fm.status === 'ranked' && fm.magicScore !== undefined ? (
                            <ScoreBadge score={fm.magicScore} size="sm" />
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-500 text-[10px] font-semibold">
                              Bookmarked
                            </span>
                          )}
                        </div>
                        {fm.notes && (
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 pl-8 italic whitespace-pre-wrap">
                            &ldquo;{fm.notes}&rdquo;
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Your rankings + actions (or Save to Want to Try + Maps in Friend Read-Only mode) */}
              {!readOnly ? (
                <div className="space-y-2 pt-1">
                  <YourRankings
                    rankings={myRankings.length > 0 ? myRankings : [restaurant]}
                    addable={onAddToList ? otherLists : []}
                    currentId={restaurant.id}
                    onSelect={onSelectRanking}
                    onReRank={(entry) => {
                      onClose();
                      onReRank(entry);
                    }}
                    onAdd={(category) => {
                      onClose();
                      onAddToList?.(restaurant, category);
                    }}
                  />

                  {onMove && otherLists.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setIsMoving((v) => !v)}
                        className="w-full py-2.5 px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-sm font-medium flex items-center justify-center gap-2 transition-colors"
                      >
                        <ArrowRightLeft className="w-4 h-4" />
                        <span>Move to another list</span>
                      </button>
                      {isMoving && (
                        <div className="flex flex-wrap gap-1.5 pt-2">
                          {otherLists.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => {
                                onClose();
                                onMove(restaurant, c);
                              }}
                              className="px-3 py-1.5 rounded-full border border-zinc-200 dark:border-zinc-700 hover:border-emerald-500 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors"
                            >
                              {CATEGORY_EMOJI[c]} {CATEGORY_LABEL[c]}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsEditMode(true)}
                      className="py-2.5 px-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center justify-center gap-1 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleShareSpot}
                      className="py-2.5 px-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center justify-center gap-1 transition-colors"
                    >
                      {copiedSpotShare ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <ShareIcon className="w-3.5 h-3.5 shrink-0" />
                          <span>Share</span>
                        </>
                      )}
                    </button>

                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-2.5 px-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-medium flex items-center justify-center gap-1 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>{link.label}</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => {
                        onDelete(restaurant.id);
                      }}
                      className="py-2.5 px-2 rounded-xl bg-zinc-100 hover:bg-rose-50 dark:bg-zinc-800 dark:hover:bg-rose-950/40 text-zinc-500 hover:text-rose-600 dark:text-zinc-400 dark:hover:text-rose-400 text-xs font-medium flex items-center justify-center gap-1 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  {myEntry ? (
                    // Already in your list: your own rank and score, and a way to re-rank it
                    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200/80 dark:border-zinc-800 p-2.5 pl-3.5">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">You ranked it</p>
                        <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          #{myEntry.rankIndex + 1} in your {CATEGORY_LABEL[myEntry.category]}
                        </p>
                      </div>
                      <ScoreBadge score={myEntry.magicScore} size="sm" />
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onReRank(myEntry);
                        }}
                        className="shrink-0 py-2.5 px-3.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Re-rank
                      </button>
                    </div>
                  ) : (
                    onRankForMe && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onRankForMe(restaurant);
                        }}
                        className="w-full py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                      >
                        <Check className="w-4 h-4" strokeWidth={2.5} />
                        <span>{copy.done} – rank it</span>
                      </button>
                    )
                  )}
                  {onSaveFromFriendToBookmark && !myEntry && (
                    <button
                      type="button"
                      onClick={() => {
                        onSaveFromFriendToBookmark(restaurant);
                        onClose();
                      }}
                      className={`w-full py-3 px-4 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors ${
                        isBookmarkedInMyList
                          ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-300'
                          : onRankForMe
                            ? 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      <Bookmark
                        className={`w-4 h-4 ${isBookmarkedInMyList ? 'fill-current' : ''}`}
                      />
                      <span>
                        {isBookmarkedInMyList
                          ? `Remove from ${copy.want}`
                          : `Save to ${copy.want}${
                              friendOwnerName ? ` (Rec by ${friendOwnerName})` : ''
                            }`}
                      </span>
                    </button>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleShareSpot}
                      className="py-2.5 px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
                    >
                      {copiedSpotShare ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <ShareIcon className="w-3.5 h-3.5" />
                          <span>{restaurant.media ? 'Share' : 'Share Spot'}</span>
                        </>
                      )}
                    </button>

                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-2.5 px-4 rounded-2xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{link.site}</span>
                    </a>
                  </div>
                </div>
              )}

              {renderReviews && (
                <div className="pt-2">{renderReviews(restaurant.placeId, restaurant.category, restaurant.name)}</div>
              )}
            </div>
          ) : (
            /* Edit Menu */
            <form ref={scrollContainerRef} onSubmit={handleSave} className="px-5 pb-6 space-y-4 overflow-y-auto">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    {copy.tagLabel}
                  </label>
                  <div
                    className={`flex items-center gap-1 ${showsPrice(restaurant.category) ? '' : 'hidden'}`}
                  >
                    {/* Free is for sights (museums, parks); meals and stays start at $ */}
                    {(CATEGORY_GROUP[restaurant.category] === 'explore' ? [0, 1, 2, 3, 4] : [1, 2, 3, 4]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPriceLevel(priceLevel === p ? undefined : p)}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          priceLevel === p
                            ? 'bg-zinc-900 text-white dark:bg-emerald-500 dark:text-zinc-950'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-500'
                        }`}
                      >
                        {priceTierLabel(p)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {allCuisineOptions.map((c) => {
                    const active = cuisines.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleCuisine(c)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-zinc-900 text-white dark:bg-emerald-500 dark:text-zinc-950'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center justify-between gap-2 mb-1.5">
                  <span>List Note (Optional)</span>
                  <span className="text-[11px] font-medium normal-case tracking-normal text-zinc-400">
                    Visible to friends
                  </span>
                </label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={copy.notePlaceholder}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 leading-relaxed resize-y min-h-[96px] focus:outline-none"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold uppercase tracking-wider text-amber-800/80 dark:text-amber-300/85 flex items-center justify-between gap-2 mb-1.5">
                  <span className="flex items-center gap-1.5">
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>Private Note (Optional)</span>
                  </span>
                  <span className="text-[11px] font-medium normal-case tracking-normal text-amber-700/75 dark:text-amber-300/75">
                    Only you
                  </span>
                </label>
                <textarea
                  rows={3}
                  value={privateNotes}
                  onChange={(e) => setPrivateNotes(e.target.value)}
                  placeholder="Just for you—never shared with friends"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-amber-50/40 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-800/40 text-xs text-zinc-900 dark:text-zinc-100 leading-relaxed resize-y min-h-[80px] focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditMode(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-zinc-900 dark:bg-emerald-500 text-white dark:text-zinc-950 text-xs font-semibold"
                >
                  Save
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </Sheet>
  );
};
