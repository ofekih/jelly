import type {
  AiNoteVisibility,
  BookmarkEntry,
  ItemPrice,
  MediaInfo,
  PlaceCandidate,
  PriceRange,
  RestaurantEntry,
  SharedListPayload,
  SpotCategory,
  SpotGroup,
} from '../../../src/types';
import type { CommunityStat } from '../../../src/lib/friendsService';
import type { StoredPrediction } from '../../../src/lib/predictions';
import type { PendingPlacement, PlacedSpot } from '../../../src/lib/rankingActions';
import type { SxSSearchState } from '../../../src/lib/rankingEngine';

export type McpScope = 'mcp:read' | 'mcp:write';

export interface JellyMcpContext {
  uid: string;
  email?: string;
  displayName?: string;
  enableWrite: boolean;
  scopes: string[];
  clientName?: string;
}

export interface UserProfileSummary {
  uid: string;
  displayName?: string;
  handle?: string;
  email?: string;
  defaultCity?: string;
  linearRatingScale?: boolean;
  aiNoteVisibility?: AiNoteVisibility;
  followingIds: string[];
  photoURL?: string;
}

export interface UserState {
  profile: UserProfileSummary;
  restaurants: RestaurantEntry[];
  bookmarks: BookmarkEntry[];
  predictions: Map<string, StoredPrediction>;
}

export interface FriendSummary {
  uid: string;
  name: string;
  handle?: string;
  photoURL?: string;
  rankedCount: number;
  tasteMatchPct: number | null;
  sharedCount: number;
}

export interface SpotReviewItem {
  uid: string;
  authorName: string;
  authorHandle?: string;
  text: string;
  score: number;
  createdAt: number;
  updatedAt: number;
  up: number;
  down: number;
  isOwn: boolean;
  isFriend: boolean;
}

export interface CatalogSearchResult {
  placeId: string;
  name: string;
  subtitle?: string;
  category: SpotCategory;
  categories: SpotCategory[];
  suggestedCategories?: SpotCategory[];
  tags: string[];
  city?: string;
  neighborhood?: string;
  formattedAddress: string;
  lat?: number;
  lng?: number;
  distanceMiles?: number;
  googleMapsUri?: string;
  priceLevel?: number;
  priceRange?: PriceRange;
  primaryTypeDisplay?: string;
  media?: MediaInfo;
  source: PlaceCandidate['source'];
  alreadyRanked?: { rank: number; score: number; category: SpotCategory };
  alreadyBookmarked?: { category: SpotCategory };
  predictedScore?: number;
  predictionConfidence?: string;
  communityAvg?: number;
  communityCount?: number;
}

export interface CatalogSearchResponse {
  results: CatalogSearchResult[];
  attribution?: { provider: string; url?: string };
  note?: string;
}

export interface RankingSessionState {
  id: string;
  uid: string;
  category: SpotCategory;
  placement: PendingPlacement;
  poolIds: string[];
  searchState: SxSSearchState;
  removeBookmarkId?: string;
  noteOverrides?: { notes?: string; favoriteDishes?: string; privateNotes?: string };
  createdAt: number;
  expiresAt: number;
}

export interface JellyMcpBackend {
  getUserState(uid: string): Promise<UserState>;
  getFriends(uid: string, myRestaurants: RestaurantEntry[]): Promise<{ friends: FriendSummary[]; lists: SharedListPayload[] }>;
  getFriendList(uid: string, friendQuery: string): Promise<{ friend: FriendSummary; list: SharedListPayload }>;
  getPlaceStats(keys: string[]): Promise<Record<string, CommunityStat | null>>;
  getItemPrice(placeId: string): Promise<ItemPrice | null>;
  getSpotReviews(placeKey: string, myUid: string, friendUids: Set<string>): Promise<SpotReviewItem[]>;
  searchCatalog(
    uid: string,
    query: string,
    options?: { category?: SpotCategory; group?: SpotGroup; city?: string; lat?: number; lng?: number }
  ): Promise<CatalogSearchResponse>;
  saveBookmark(
    uid: string,
    bookmark: BookmarkEntry,
    allRestaurants: RestaurantEntry[],
    allBookmarks: BookmarkEntry[]
  ): Promise<BookmarkEntry>;
  removeBookmark(
    uid: string,
    bookmarkId: string,
    allRestaurants: RestaurantEntry[],
    allBookmarks: BookmarkEntry[]
  ): Promise<void>;
  updateRankedSpot(
    uid: string,
    updated: RestaurantEntry,
    allRestaurants: RestaurantEntry[],
    allBookmarks: BookmarkEntry[]
  ): Promise<RestaurantEntry>;
  updateBookmarkSpot(
    uid: string,
    updated: BookmarkEntry,
    allRestaurants: RestaurantEntry[],
    allBookmarks: BookmarkEntry[]
  ): Promise<BookmarkEntry>;
  setAiNoteVisibility(uid: string, visibility: AiNoteVisibility): Promise<void>;
  saveReview(uid: string, placeKey: string, text: string, score: number): Promise<SpotReviewItem>;
  deleteReview(uid: string, placeKey: string): Promise<boolean>;
  commitPlacedSpot(
    uid: string,
    previousRestaurants: RestaurantEntry[],
    placed: PlacedSpot,
    allBookmarks: BookmarkEntry[],
    removeBookmarkId?: string
  ): Promise<PlacedSpot>;
  commitReorderedCategory(
    uid: string,
    previousRestaurants: RestaurantEntry[],
    nextRestaurants: RestaurantEntry[],
    category: SpotCategory,
    allBookmarks: BookmarkEntry[]
  ): Promise<void>;
  commitDeletedSpot(
    uid: string,
    deletedEntry: RestaurantEntry,
    nextRestaurants: RestaurantEntry[],
    allBookmarks: BookmarkEntry[]
  ): Promise<{ deletedReview: boolean }>;
  createRankingSession(session: RankingSessionState): Promise<void>;
  getRankingSession(uid: string, sessionId: string): Promise<RankingSessionState | null>;
  updateRankingSession(session: RankingSessionState): Promise<void>;
  deleteRankingSession(uid: string, sessionId: string): Promise<void>;
}
