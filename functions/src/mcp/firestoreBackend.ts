import { FieldValue, Timestamp, type Firestore, type WriteBatch } from 'firebase-admin/firestore';
import {
  CATEGORY_GROUP,
  GROUP_CATEGORIES,
  type BookmarkEntry,
  type ItemPrice,
  type PlaceCandidate,
  type RestaurantEntry,
  type SharedListPayload,
  type SpotCategory,
  type SpotGroup,
} from '../../../src/types';
import { autoCategorizePlace } from '../../../src/lib/categorizer';
import { loadBookmarks, loadRestaurants } from '../../../src/lib/categoryLists';
import { computeUserTasteSimilarity, deriveDefaultHandle, sanitizeHandle, type CommunityStat } from '../../../src/lib/friendsService';
import { haversineDistanceMiles, homeCoords, type UserCoordinates } from '../../../src/lib/geo';
import { bookToCandidate, gameToCandidate, spotPlaceLabel, titleToCandidate } from '../../../src/lib/media';
import { parseItemPrice } from '../../../src/lib/itemPrices';
import { parsePredictionsDoc } from '../../../src/lib/predictions';
import { fromGooglePriceRange, GOOGLE_PRICE_LEVEL } from '../../../src/lib/price';
import { buildPublicLists } from '../../../src/lib/publicList';
import { normalizeName } from '../../../src/lib/tasteModel';
import { searchBooks } from '../books';
import { searchBoardGames, searchVideoGames } from '../games';
import { cleanQuery, searchTitles } from '../tmdb';
import type {
  CatalogSearchResponse,
  CatalogSearchResult,
  FriendSummary,
  JellyMcpBackend,
  RankingSessionState,
  SpotReviewItem,
  UserProfileSummary,
  UserState,
} from './types';

export interface SearchSecrets {
  tmdbReadToken: () => string;
  googleBooksKey: () => string;
  bggToken: () => string;
  twitchClientId: () => string;
  twitchClientSecret: () => string;
  placesServerApiKey?: () => string;
}

const IN_QUERY_LIMIT = 30;
const MAX_BATCH_WRITES = 450;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Recursively drops `undefined` object fields & array items while keeping Firestore sentinels intact. */
function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined).map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = stripUndefinedDeep(v);
    }
    return out as T;
  }
  return value;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .filter((k) => v[k] !== undefined)
            .map((k) => [k, v[k]])
        )
      : v
  );
}

function changedDocs<T extends { id: string }>(next: T[], prev: T[]): T[] {
  const prevById = new Map(prev.map((item) => [item.id, stableStringify(item)]));
  return next.filter((item) => prevById.get(item.id) !== stableStringify(item));
}

async function commitOps(db: Firestore, ops: Array<(batch: WriteBatch) => void>): Promise<void> {
  for (const group of chunk(ops, MAX_BATCH_WRITES)) {
    const batch = db.batch();
    group.forEach((op) => op(batch));
    await batch.commit();
  }
}

function toMillis(v: unknown, fallback = Date.now()): number {
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return fallback;
}

function toCount(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

function nameSearchKey(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function parseSharedList(id: string, data: Record<string, unknown>): SharedListPayload {
  const loadedRestaurants = loadRestaurants(Array.isArray(data.restaurants) ? data.restaurants : []);
  const loadedBookmarks = Array.isArray(data.bookmarks) ? loadBookmarks(data.bookmarks) : [];
  const followingIds = Array.isArray(data.followingIds)
    ? data.followingIds.filter((uid): uid is string => typeof uid === 'string')
    : undefined;
  return {
    id,
    ownerUid: typeof data.ownerUid === 'string' && data.ownerUid ? data.ownerUid : id,
    ownerName: typeof data.ownerName === 'string' && data.ownerName ? data.ownerName : 'Friend',
    displayName:
      (typeof data.displayName === 'string' && data.displayName) ||
      (typeof data.ownerName === 'string' && data.ownerName) ||
      'Friend',
    handle: typeof data.handle === 'string' && data.handle ? data.handle : undefined,
    photoURL: typeof data.photoURL === 'string' && data.photoURL ? data.photoURL : undefined,
    title: typeof data.title === 'string' ? data.title : undefined,
    restaurants: loadedRestaurants,
    bookmarks: loadedBookmarks,
    followingIds,
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
  };
}

function extractFollowingIds(userData: Record<string, unknown> | undefined, profileData: Record<string, unknown> | undefined): string[] {
  const out = new Set<string>();
  for (const source of [userData?.followingIds, profileData?.followingIds]) {
    if (Array.isArray(source)) {
      for (const id of source) if (typeof id === 'string' && id) out.add(id);
    }
  }
  if (out.size === 0 && Array.isArray(userData?.friends)) {
    for (const f of userData.friends) {
      if (f && typeof f === 'object') {
        const uid = (f as Record<string, unknown>).uid ?? (f as Record<string, unknown>).shareId;
        if (typeof uid === 'string' && uid) out.add(uid);
      }
    }
  }
  return [...out];
}

const NYC_BOROUGHS = new Set(['Brooklyn', 'Manhattan', 'Queens', 'Bronx', 'The Bronx', 'Staten Island']);

function extractCityAndNeighborhood(formattedAddress: string, addressComponents: any[]): { city?: string; neighborhood?: string } {
  if (Array.isArray(addressComponents) && addressComponents.length > 0) {
    let neighborhood: string | undefined;
    let sublocality: string | undefined;
    let locality: string | undefined;
    let postalTown: string | undefined;
    for (const comp of addressComponents) {
      const types: string[] = Array.isArray(comp?.types) ? comp.types : [];
      const text = comp?.longText || comp?.shortText;
      if (!text) continue;
      if (!neighborhood && types.includes('neighborhood')) neighborhood = text;
      if (!sublocality && (types.includes('sublocality_level_1') || types.includes('sublocality'))) sublocality = text;
      if (!locality && types.includes('locality')) locality = text;
      if (!postalTown && types.includes('postal_town')) postalTown = text;
    }
    if (!locality && sublocality && NYC_BOROUGHS.has(sublocality)) {
      return { neighborhood: neighborhood || sublocality, city: 'New York' };
    }
    const city = locality || postalTown || sublocality;
    const resolvedNeighborhood = neighborhood || (sublocality && sublocality !== city ? sublocality : undefined);
    if (city || resolvedNeighborhood) return { city, neighborhood: resolvedNeighborhood };
  }
  if (!formattedAddress) return {};
  const parts = formattedAddress.split(',').map((p) => p.trim());
  if (parts.length >= 3) {
    return {
      city: parts[parts.length - 3],
      neighborhood: parts.length >= 4 && parts[parts.length - 4] !== parts[0] ? parts[parts.length - 4] : undefined,
    };
  }
  if (parts.length === 2) return { city: parts[0] };
  return {};
}

async function searchGooglePlacesText(
  query: string,
  apiKey: string,
  city?: string,
  biasCoords?: UserCoordinates | null
): Promise<PlaceCandidate[]> {
  const textQuery = city?.trim() && !query.toLowerCase().includes(city.trim().toLowerCase())
    ? `${query} ${city.trim()}`
    : query;
  const body: Record<string, unknown> = { textQuery, maxResultCount: 10 };
  if (biasCoords) {
    body.locationBias = {
      circle: {
        center: { latitude: biasCoords.lat, longitude: biasCoords.lng },
        radius: 15000,
      },
    };
  }
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': [
        'places.id',
        'places.displayName',
        'places.formattedAddress',
        'places.shortFormattedAddress',
        'places.addressComponents',
        'places.location',
        'places.types',
        'places.primaryType',
        'places.primaryTypeDisplayName',
        'places.priceLevel',
        'places.priceRange',
        'places.googleMapsUri',
        'places.servesBreakfast',
        'places.servesBrunch',
        'places.servesLunch',
        'places.servesDinner',
        'places.servesCoffee',
        'places.servesDessert',
        'places.servesCocktails',
        'places.servesWine',
        'places.servesBeer',
      ].join(','),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Places search failed (${res.status})`);
  const data = (await res.json()) as { places?: any[] };
  return (data.places || []).map((p) => {
    const name = p.displayName?.text || query;
    const formattedAddress = p.formattedAddress || p.shortFormattedAddress || '';
    const { city: c, neighborhood: n } = extractCityAndNeighborhood(formattedAddress, p.addressComponents);
    const countryComp = Array.isArray(p.addressComponents)
      ? p.addressComponents.find((comp: any) => Array.isArray(comp?.types) && comp.types.includes('country'))
      : undefined;
    const categorized = autoCategorizePlace({
      name,
      types: p.types,
      countryCode: countryComp?.shortText,
      countryName: countryComp?.longText || countryComp?.shortText,
      primaryType: p.primaryType,
      primaryTypeDisplayName: p.primaryTypeDisplayName?.text,
      servesBreakfast: p.servesBreakfast,
      servesBrunch: p.servesBrunch,
      servesLunch: p.servesLunch,
      servesDinner: p.servesDinner,
      servesCoffee: p.servesCoffee,
      servesDessert: p.servesDessert,
      servesCocktails: p.servesCocktails,
      servesWine: p.servesWine,
      servesBeer: p.servesBeer,
    });
    const isDest = categorized.categories.some((cat) => CATEGORY_GROUP[cat] === 'travel');
    const priceLevel =
      typeof p.priceLevel === 'string' && p.priceLevel in GOOGLE_PRICE_LEVEL
        ? GOOGLE_PRICE_LEVEL[p.priceLevel]
        : undefined;
    const priceRange = fromGooglePriceRange(p.priceRange);
    return {
      placeId: p.id || `manual_${Date.now()}`,
      name,
      formattedAddress,
      city: isDest ? undefined : c,
      neighborhood: isDest ? undefined : n,
      lat: p.location?.latitude,
      lng: p.location?.longitude,
      googleMapsUri: p.googleMapsUri,
      ...(priceLevel !== undefined ? { priceLevel } : {}),
      ...(priceRange && priceLevel !== undefined ? { priceRange } : {}),
      categories: categorized.categories,
      cuisines: categorized.cuisines,
      primaryTypeDisplay: categorized.primaryTypeDisplay,
      source: 'google_places',
    } satisfies PlaceCandidate;
  });
}

async function searchPhotonPlaces(
  query: string,
  city?: string,
  biasCoords?: UserCoordinates | null
): Promise<PlaceCandidate[]> {
  try {
    const effectiveQuery =
      city?.trim() && !query.toLowerCase().includes(city.trim().toLowerCase())
        ? `${query} ${city.trim()}`
        : query;
    let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(effectiveQuery)}&limit=10`;
    if (biasCoords) {
      url += `&lat=${biasCoords.lat}&lon=${biasCoords.lng}`;
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: any[] };
    const features = Array.isArray(data.features) ? data.features : [];
    const candidates: PlaceCandidate[] = [];
    const seenKeys = new Set<string>();
    for (const f of features) {
      const props = f?.properties || {};
      const coords = f?.geometry?.coordinates || [];
      const name = typeof props.name === 'string' ? props.name : '';
      if (!name) continue;
      const osmKey = props.osm_key || '';
      const osmValue = props.osm_value || '';
      const addressParts = [
        props.housenumber ? `${props.housenumber} ${props.street || ''}`.trim() : props.street,
        props.district || props.suburb || props.locality,
        props.city || props.town || props.county,
        props.state,
      ].filter(Boolean);
      const formattedAddress = addressParts.join(', ') || props.country || '';
      const cityVal = props.city || props.town;
      const dedupeKey = `${normalizeName(name)}|${(cityVal || props.state || '').toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const { categories, cuisines, primaryTypeDisplay } = autoCategorizePlace({
        name,
        osmPlace: osmKey === 'place' ? osmValue : undefined,
        countryCode: props.countrycode,
        countryName: props.country,
        osmAmenity: osmValue,
        osmCuisine: props.cuisine,
        types: osmKey === 'amenity' || osmKey === 'shop' ? [osmValue] : [],
      });

      const lng = typeof coords[0] === 'number' ? coords[0] : undefined;
      const lat = typeof coords[1] === 'number' ? coords[1] : undefined;
      candidates.push({
        placeId: `osm_${props.osm_type || 'N'}${props.osm_id || Math.random().toString(36).slice(2, 8)}`,
        name,
        formattedAddress,
        neighborhood: props.district || props.suburb || props.locality,
        city: cityVal,
        lat,
        lng,
        googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${name} ${formattedAddress}`
        )}`,
        categories,
        cuisines,
        primaryTypeDisplay,
        source: 'osm_photon',
      });
    }
    return candidates;
  } catch {
    return [];
  }
}

export function createFirestoreBackend(db: Firestore, secrets: SearchSecrets): JellyMcpBackend {
  async function getUserState(uid: string): Promise<UserState> {
    const [userSnap, profileSnap, restSnap, bmSnap, predSnap] = await Promise.all([
      db.doc(`users/${uid}`).get(),
      db.doc(`profiles/${uid}`).get(),
      db.collection(`users/${uid}/restaurants`).get(),
      db.collection(`users/${uid}/bookmarks`).get(),
      db.doc(`users/${uid}/private/predictions`).get(),
    ]);

    const userData = userSnap.data() ?? {};
    const profileData = profileSnap.data() ?? {};
    const profile: UserProfileSummary = {
      uid,
      displayName:
        (typeof userData.displayName === 'string' && userData.displayName) ||
        (typeof profileData.displayName === 'string' && profileData.displayName) ||
        undefined,
      handle:
        (typeof userData.handle === 'string' && userData.handle) ||
        (typeof profileData.handle === 'string' && profileData.handle) ||
        undefined,
      email: typeof userData.email === 'string' ? userData.email : undefined,
      defaultCity: typeof userData.defaultCity === 'string' ? userData.defaultCity : undefined,
      linearRatingScale: typeof userData.linearRatingScale === 'boolean' ? userData.linearRatingScale : undefined,
      followingIds: extractFollowingIds(userData, profileData).filter((id) => id !== uid),
      photoURL:
        (typeof userData.customPhotoURL === 'string' && userData.customPhotoURL) ||
        (typeof userData.photoURL === 'string' && userData.photoURL) ||
        (typeof profileData.photoURL === 'string' && profileData.photoURL) ||
        undefined,
    };

    const restaurants = loadRestaurants(restSnap.docs.map((d) => ({ ...d.data(), id: d.id })));
    const bookmarks = loadBookmarks(bmSnap.docs.map((d) => ({ ...d.data(), id: d.id })));
    const predictions = parsePredictionsDoc(predSnap.exists ? (predSnap.data() as Record<string, unknown>) : undefined);

    return { profile, restaurants, bookmarks, predictions };
  }

  async function getFriends(
    uid: string,
    myRestaurants: RestaurantEntry[]
  ): Promise<{ friends: FriendSummary[]; lists: SharedListPayload[] }> {
    const [userSnap, profileSnap] = await Promise.all([
      db.doc(`users/${uid}`).get(),
      db.doc(`profiles/${uid}`).get(),
    ]);
    const followingIds = extractFollowingIds(userSnap.data(), profileSnap.data()).filter((id) => id !== uid);
    if (followingIds.length === 0) return { friends: [], lists: [] };

    const profileRefs = followingIds.map((fid) => db.doc(`profiles/${fid}`));
    const listRefs = followingIds.map((fid) => db.doc(`sharedLists/${fid}`));
    const [profileSnaps, listSnaps] = await Promise.all([
      db.getAll(...profileRefs),
      db.getAll(...listRefs),
    ]);

    const lists: SharedListPayload[] = [];
    const friends: FriendSummary[] = [];
    for (let i = 0; i < followingIds.length; i++) {
      const fid = followingIds[i];
      const pSnap = profileSnaps[i];
      const lSnap = listSnaps[i];
      const pData = pSnap.exists ? pSnap.data()! : {};
      const parsedList: SharedListPayload = lSnap.exists
        ? parseSharedList(fid, lSnap.data()!)
        : {
            id: fid,
            ownerUid: fid,
            ownerName:
              (typeof pData.displayName === 'string' && pData.displayName.split(' ')[0]) || 'Friend',
            displayName: typeof pData.displayName === 'string' ? pData.displayName : 'Friend',
            handle: typeof pData.handle === 'string' ? pData.handle : undefined,
            photoURL: typeof pData.photoURL === 'string' ? pData.photoURL : undefined,
            restaurants: [],
            bookmarks: [],
            createdAt: 0,
            updatedAt: 0,
          };
      lists.push(parsedList);
      const sim = computeUserTasteSimilarity(myRestaurants, parsedList.restaurants || []);
      friends.push({
        uid: fid,
        name: parsedList.displayName || parsedList.ownerName || 'Friend',
        handle: parsedList.handle || (typeof pData.handle === 'string' ? pData.handle : undefined),
        photoURL: parsedList.photoURL,
        rankedCount:
          typeof pData.rankedCount === 'number' ? pData.rankedCount : parsedList.restaurants.length,
        tasteMatchPct: sim.tasteMatchPct,
        sharedCount: sim.sharedCount,
      });
    }

    return { friends, lists };
  }

  async function getFriendList(
    uid: string,
    friendQuery: string
  ): Promise<{ friend: FriendSummary; list: SharedListPayload }> {
    const state = await getUserState(uid);
    const { friends, lists } = await getFriends(uid, state.restaurants);
    if (friends.length === 0) {
      throw new Error('You are not following any friends on jelly yet.');
    }
    const q = friendQuery.trim();
    const qNoAt = q.replace(/^@+/, '').toLowerCase();
    const listByUid = new Map(lists.map((l) => [l.ownerUid || l.id, l]));

    const exact = friends.filter(
      (f) =>
        f.uid === q ||
        (f.handle && f.handle.toLowerCase() === qNoAt) ||
        f.name.toLowerCase() === q.toLowerCase()
    );
    const matches =
      exact.length > 0
        ? exact
        : friends.filter(
            (f) =>
              f.name.toLowerCase().includes(q.toLowerCase()) ||
              (f.handle && f.handle.toLowerCase().includes(qNoAt))
          );

    if (matches.length === 0) {
      throw new Error(
        `No followed friend matching "${friendQuery}". Followed friends: ${friends
          .map((f) => `${f.name}${f.handle ? ` (@${f.handle})` : ''}`)
          .join(', ')}.`
      );
    }
    if (matches.length > 1) {
      throw new Error(
        `Multiple friends match "${friendQuery}": ${matches
          .map((f) => `${f.name}${f.handle ? ` (@${f.handle})` : ''} [uid=${f.uid}]`)
          .join(', ')}.`
      );
    }
    const friend = matches[0];
    return { friend, list: listByUid.get(friend.uid)! };
  }

  async function getPlaceStats(keys: string[]): Promise<Record<string, CommunityStat | null>> {
    const out: Record<string, CommunityStat | null> = {};
    const unique = [...new Set(keys.filter(Boolean))];
    for (const k of unique) out[k] = null;
    if (unique.length === 0) return out;
    for (const group of chunk(unique, IN_QUERY_LIMIT)) {
      const snaps = await db.getAll(...group.map((id) => db.doc(`placeStats/${id}`)));
      for (const snap of snaps) {
        if (!snap.exists) continue;
        const d = snap.data()!;
        if (typeof d.sum === 'number' && typeof d.count === 'number') {
          out[snap.id] = { sum: d.sum, count: d.count };
        }
      }
    }
    return out;
  }

  async function getItemPrice(placeId: string): Promise<ItemPrice | null> {
    if (!placeId || placeId.includes('/')) return null;
    const snap = await db.doc(`prices/${placeId}`).get();
    return snap.exists ? parseItemPrice(snap.data()) : null;
  }

  async function getSpotReviews(
    placeKey: string,
    myUid: string,
    friendUids: Set<string>
  ): Promise<SpotReviewItem[]> {
    const col = db.collection(`placeReviews/${placeKey}/reviews`);
    const [recentSnap, ownSnap] = await Promise.all([
      col.orderBy('updatedAt', 'desc').limit(20).get(),
      col.doc(myUid).get(),
    ]);
    const rawByUid = new Map<string, Record<string, unknown>>();
    for (const docSnap of recentSnap.docs) {
      rawByUid.set(docSnap.id, docSnap.data());
    }
    if (ownSnap.exists) rawByUid.set(myUid, ownSnap.data()!);

    const authorUids = [...rawByUid.keys()];
    const profileSnaps =
      authorUids.length > 0 ? await db.getAll(...authorUids.map((u) => db.doc(`profiles/${u}`))) : [];
    const profiles = new Map(profileSnaps.map((s) => [s.id, s.exists ? s.data()! : {}]));

    const items: SpotReviewItem[] = [];
    for (const [authorUid, data] of rawByUid) {
      if (typeof data.text !== 'string' || !data.text.trim() || typeof data.score !== 'number') continue;
      const p = profiles.get(authorUid) ?? {};
      items.push({
        uid: authorUid,
        authorName:
          typeof p.displayName === 'string' && p.displayName.trim() ? p.displayName.trim() : 'jelly user',
        authorHandle: typeof p.handle === 'string' && p.handle ? p.handle : undefined,
        text: data.text,
        score: data.score,
        createdAt: toMillis(data.createdAt),
        updatedAt: toMillis(data.updatedAt),
        up: toCount(data.up),
        down: toCount(data.down),
        isOwn: authorUid === myUid,
        isFriend: friendUids.has(authorUid),
      });
    }

    const tier = (r: SpotReviewItem) => (r.isOwn ? 0 : r.isFriend ? 1 : 2);
    items.sort((a, b) => tier(a) - tier(b) || b.updatedAt - a.updatedAt);
    return items;
  }

  async function republishPublicDocs(
    uid: string,
    restaurants: RestaurantEntry[],
    bookmarks: BookmarkEntry[]
  ): Promise<void> {
    const [userSnap, profileSnap] = await Promise.all([
      db.doc(`users/${uid}`).get(),
      db.doc(`profiles/${uid}`).get(),
    ]);
    const userData = userSnap.data() ?? {};
    const profileData = profileSnap.data() ?? {};

    const displayName =
      (typeof userData.displayName === 'string' && userData.displayName) ||
      (typeof profileData.displayName === 'string' && profileData.displayName) ||
      null;
    const email = typeof userData.email === 'string' ? userData.email : null;
    const ownerName = displayName ? displayName.split(' ')[0] : 'Friend';
    const rawHandle =
      (typeof userData.handle === 'string' && userData.handle) ||
      (typeof profileData.handle === 'string' && profileData.handle) ||
      '';
    const handle = sanitizeHandle(rawHandle) || deriveDefaultHandle(displayName, email, uid);
    const photoURL =
      (typeof userData.customPhotoURL === 'string' && userData.customPhotoURL) ||
      (typeof userData.photoURL === 'string' && userData.photoURL) ||
      (typeof profileData.photoURL === 'string' && profileData.photoURL) ||
      null;
    const followingIds = extractFollowingIds(userData, profileData).filter((id) => id !== uid);

    const lists = buildPublicLists(restaurants, bookmarks);
    const now = Date.now();
    const sharedPayload: Record<string, unknown> = {
      id: uid,
      ownerUid: uid,
      ownerName,
      displayName: displayName || ownerName,
      handle,
      restaurants: lists.restaurants,
      bookmarks: lists.bookmarks,
      followingIds: FieldValue.delete(),
      photoURL: photoURL || FieldValue.delete(),
      updatedAt: now,
    };

    const resolvedDisplayName = (displayName || ownerName).trim().slice(0, 200);
    const profileUpdate: Record<string, unknown> = {
      handle,
      handleLower: handle,
      displayName: resolvedDisplayName,
      nameLower: nameSearchKey(resolvedDisplayName).slice(0, 200),
      followingIds: [...new Set(followingIds)].slice(0, 2000),
      rankedCount: Math.max(0, Math.min(100000, Math.floor(restaurants.length))),
      updatedAt: now,
    };
    if (photoURL && photoURL.length <= 1000) profileUpdate.photoURL = photoURL;
    else profileUpdate.photoURL = FieldValue.delete();

    await Promise.all([
      db.doc(`sharedLists/${uid}`).set(stripUndefinedDeep(sharedPayload), { merge: true }),
      db.doc(`profiles/${uid}`).set(stripUndefinedDeep(profileUpdate), { merge: true }),
    ]);
  }

  async function searchCatalog(
    uid: string,
    rawQuery: string,
    options: { category?: SpotCategory; group?: SpotGroup; city?: string; lat?: number; lng?: number } = {}
  ): Promise<CatalogSearchResponse> {
    const q = cleanQuery(rawQuery) ?? rawQuery.trim();
    const state = await getUserState(uid);
    const category = options.category;
    const effectiveGroup: SpotGroup | undefined = category ? CATEGORY_GROUP[category] : options.group;
    let candidates: PlaceCandidate[] = [];
    let attribution: CatalogSearchResponse['attribution'];
    let note: string | undefined;

    if (category === 'movies' || category === 'tv_shows' || effectiveGroup === 'watch') {
      const titles = await searchTitles(q, secrets.tmdbReadToken());
      const mapped = titles.map(titleToCandidate);
      if (category) {
        const exactKind = mapped.filter((c) => c.categories.includes(category));
        candidates = exactKind.length > 0 ? exactKind : mapped;
        if (exactKind.length === 0 && mapped.length > 0) {
          note = `No exact matches in ${category}; showing other Watch matches.`;
        }
      } else {
        candidates = mapped;
      }
      attribution = { provider: 'TMDB', url: 'https://www.themoviedb.org/' };
    } else if (category === 'fiction' || category === 'nonfiction' || effectiveGroup === 'read') {
      const books = await searchBooks(q, secrets.googleBooksKey());
      candidates = books.map(bookToCandidate);
      attribution = { provider: 'Google Books', url: 'https://books.google.com/' };
    } else if (category === 'board_games') {
      const games = await searchBoardGames(q, secrets.bggToken());
      candidates = games.map((g) => gameToCandidate(g, 'board_games'));
      attribution = { provider: 'Powered by BoardGameGeek', url: 'https://boardgamegeek.com/' };
    } else if (category === 'video_games') {
      const games = await searchVideoGames(q, secrets.twitchClientId(), secrets.twitchClientSecret());
      candidates = games.map((g) => gameToCandidate(g, 'video_games'));
      attribution = { provider: 'IGDB', url: 'https://www.igdb.com/' };
    } else if (effectiveGroup === 'play') {
      const [board, video] = await Promise.all([
        searchBoardGames(q, secrets.bggToken()).then((gs) => gs.map((g) => gameToCandidate(g, 'board_games'))).catch(() => []),
        searchVideoGames(q, secrets.twitchClientId(), secrets.twitchClientSecret()).then((gs) => gs.map((g) => gameToCandidate(g, 'video_games'))).catch(() => []),
      ]);
      candidates = [...board, ...video];
      attribution = { provider: 'BoardGameGeek & IGDB', url: 'https://boardgamegeek.com/' };
    } else {
      // Place search (Eat, Explore, Travel, or unspecified category/group)
      const explicitCoords: UserCoordinates | null =
        options.lat !== undefined && options.lng !== undefined ? { lat: options.lat, lng: options.lng } : null;
      const biasCoords =
        explicitCoords ??
        (effectiveGroup === 'eat' && !options.city ? homeCoords(state.restaurants) : null);
      const biasCity =
        options.city ?? (effectiveGroup === 'eat' && !biasCoords ? state.profile.defaultCity : undefined);

      // 1. Personal & followed friends' lists (preserves real Google Place IDs already in graph)
      const { lists } = await getFriends(uid, state.restaurants);
      const allowedCats = category
        ? new Set<SpotCategory>([category])
        : effectiveGroup
        ? new Set<SpotCategory>(GROUP_CATEGORIES[effectiveGroup])
        : new Set<SpotCategory>([
            ...GROUP_CATEGORIES.eat,
            ...GROUP_CATEGORIES.explore,
            ...GROUP_CATEGORIES.travel,
          ]);
      const ql = q.toLowerCase();
      const cityLower = options.city?.trim().toLowerCase();
      const seenPlaceKeys = new Set<string>();
      const seenNameCity = new Set<string>();
      const graphPool = [
        ...state.restaurants,
        ...state.bookmarks,
        ...lists.flatMap((l) => [...(l.restaurants || []), ...(l.bookmarks || [])]),
      ];

      for (const item of graphPool) {
        if (!allowedCats.has(item.category)) continue;
        if (!item.name.toLowerCase().includes(ql)) continue;
        if (cityLower && !(item.city || '').toLowerCase().includes(cityLower)) continue;
        const pid = item.placeId || item.id;
        const nameCityKey = `${normalizeName(item.name)}|${(item.city || '').toLowerCase()}`;
        if (seenPlaceKeys.has(pid) || seenNameCity.has(nameCityKey)) continue;
        seenPlaceKeys.add(pid);
        seenNameCity.add(nameCityKey);
        candidates.push({
          placeId: pid,
          name: item.name,
          formattedAddress: item.formattedAddress,
          city: item.city,
          neighborhood: item.neighborhood,
          lat: item.lat,
          lng: item.lng,
          googleMapsUri: item.googleMapsUri,
          priceLevel: item.priceLevel,
          priceRange: item.priceRange,
          categories: item.categories?.length ? item.categories : [item.category],
          cuisines: item.cuisines || [],
          primaryTypeDisplay: item.primaryTypeDisplay,
          source: pid.startsWith('manual_') ? 'manual' : 'google_places',
        });
      }

      // 2. External place search: Google Places (if configured) else OpenStreetMap Photon
      let secretPlacesKey = '';
      try {
        secretPlacesKey = secrets.placesServerApiKey?.()?.trim() || '';
      } catch {
        secretPlacesKey = '';
      }
      const serverPlacesKey = secretPlacesKey || process.env.PLACES_SERVER_API_KEY?.trim();
      let external: PlaceCandidate[] = [];
      if (serverPlacesKey) {
        external = await searchGooglePlacesText(q, serverPlacesKey, biasCity, biasCoords);
        attribution = { provider: 'Google Places' };
      } else {
        external = await searchPhotonPlaces(q, biasCity, biasCoords);
        attribution = { provider: 'OpenStreetMap (Photon)', url: 'https://photon.komoot.io/' };
        note =
          'Live Google Places API key is not configured on the server; showing matches from your/friends’ lists and OpenStreetMap (Photon).';
      }

      if (effectiveGroup) {
        external = external.filter(
          (c) => c.categories.length === 0 || c.categories.some((cat) => CATEGORY_GROUP[cat] === effectiveGroup)
        );
      }

      for (const c of external) {
        const nameCityKey = `${normalizeName(c.name)}|${(c.city || '').toLowerCase()}`;
        if (seenPlaceKeys.has(c.placeId) || seenNameCity.has(nameCityKey)) continue;
        seenPlaceKeys.add(c.placeId);
        seenNameCity.add(nameCityKey);
        candidates.push(c);
      }

      if (explicitCoords) {
        candidates.sort((a, b) => {
          const da =
            typeof a.lat === 'number' && typeof a.lng === 'number'
              ? haversineDistanceMiles(explicitCoords.lat, explicitCoords.lng, a.lat, a.lng)
              : Infinity;
          const db =
            typeof b.lat === 'number' && typeof b.lng === 'number'
              ? haversineDistanceMiles(explicitCoords.lat, explicitCoords.lng, b.lat, b.lng)
              : Infinity;
          return da - db;
        });
      }
    }

    const fallbackCat: SpotCategory =
      category ?? (effectiveGroup ? GROUP_CATEGORIES[effectiveGroup][0] : 'restaurants');

    const statKeys = candidates
      .map((c) => {
        const targetCat = category ?? c.categories[0] ?? fallbackCat;
        return c.placeId && !c.placeId.startsWith('manual_') ? `${c.placeId}__${targetCat}` : '';
      })
      .filter(Boolean);
    const statsMap = await getPlaceStats(statKeys);

    const rankedByKey = new Map(
      state.restaurants
        .filter((r) => r.placeId)
        .map((r) => [`${r.placeId}__${r.category}`, r])
    );
    const bmByKey = new Map(
      state.bookmarks
        .filter((b) => b.placeId)
        .map((b) => [`${b.placeId}__${b.category}`, b])
    );

    const results: CatalogSearchResult[] = candidates.slice(0, 12).map((c) => {
      const suggestedCategories = c.categories.length > 0 ? c.categories : [fallbackCat];
      const targetCat =
        category && suggestedCategories.includes(category) ? category : category ?? suggestedCategories[0];
      const key = `${c.placeId}__${targetCat}`;
      const ranked = rankedByKey.get(key);
      const bm = bmByKey.get(key);
      const pred = state.predictions.get(key);
      const stat = statsMap[key];
      const distanceMiles =
        options.lat !== undefined &&
        options.lng !== undefined &&
        typeof c.lat === 'number' &&
        typeof c.lng === 'number'
          ? Math.round(haversineDistanceMiles(options.lat, options.lng, c.lat, c.lng) * 10) / 10
          : undefined;

      return {
        placeId: c.placeId,
        name: c.name,
        subtitle: spotPlaceLabel(c),
        category: targetCat,
        categories: suggestedCategories,
        suggestedCategories,
        tags: c.cuisines,
        city: c.city,
        neighborhood: c.neighborhood,
        formattedAddress: c.formattedAddress,
        lat: c.lat,
        lng: c.lng,
        ...(distanceMiles !== undefined ? { distanceMiles } : {}),
        googleMapsUri: c.googleMapsUri,
        priceLevel: c.priceLevel,
        priceRange: c.priceRange,
        primaryTypeDisplay: c.primaryTypeDisplay,
        media: c.media,
        source: c.source,
        ...(ranked ? { alreadyRanked: { rank: ranked.rankIndex + 1, score: ranked.magicScore, category: ranked.category } } : {}),
        ...(bm ? { alreadyBookmarked: { category: bm.category } } : {}),
        ...(pred
          ? {
              predictedScore: Math.round(pred.score * 10) / 10,
              predictionConfidence: pred.confidence,
            }
          : {}),
        ...(stat && stat.count > 0
          ? {
              communityAvg: Math.round((stat.sum / stat.count) * 10) / 10,
              communityCount: stat.count,
            }
          : {}),
      };
    });

    return { results, ...(attribution ? { attribution } : {}), ...(note ? { note } : {}) };
  }

  return {
    getUserState,
    getFriends,
    getFriendList,
    getPlaceStats,
    getItemPrice,
    getSpotReviews,
    searchCatalog,

    async saveBookmark(uid, bookmark, allRestaurants, allBookmarks) {
      await db.doc(`users/${uid}/bookmarks/${bookmark.id}`).set(stripUndefinedDeep(bookmark));
      const nextBookmarks = [bookmark, ...allBookmarks.filter((b) => b.id !== bookmark.id)];
      await republishPublicDocs(uid, allRestaurants, nextBookmarks);
      return bookmark;
    },

    async removeBookmark(uid, bookmarkId, allRestaurants, allBookmarks) {
      await db.doc(`users/${uid}/bookmarks/${bookmarkId}`).delete();
      const nextBookmarks = allBookmarks.filter((b) => b.id !== bookmarkId);
      await republishPublicDocs(uid, allRestaurants, nextBookmarks);
    },

    async updateRankedSpot(uid, updated, allRestaurants, allBookmarks) {
      await db.doc(`users/${uid}/restaurants/${updated.id}`).set(stripUndefinedDeep(updated));
      const nextRestaurants = allRestaurants.map((r) => (r.id === updated.id ? updated : r));
      await republishPublicDocs(uid, nextRestaurants, allBookmarks);
      return updated;
    },

    async updateBookmarkSpot(uid, updated, allRestaurants, allBookmarks) {
      await db.doc(`users/${uid}/bookmarks/${updated.id}`).set(stripUndefinedDeep(updated));
      const nextBookmarks = allBookmarks.map((b) => (b.id === updated.id ? updated : b));
      await republishPublicDocs(uid, allRestaurants, nextBookmarks);
      return updated;
    },

    async saveReview(uid, placeKey, text, score) {
      const ref = db.doc(`placeReviews/${placeKey}/reviews/${uid}`);
      const [existingSnap, profileSnap] = await Promise.all([ref.get(), db.doc(`profiles/${uid}`).get()]);
      const now = Date.now();
      if (existingSnap.exists) {
        await ref.update({
          text,
          score,
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        await ref.set({
          text,
          score,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      const pData = profileSnap.exists ? profileSnap.data()! : {};
      return {
        uid,
        authorName: typeof pData.displayName === 'string' && pData.displayName ? pData.displayName : 'You',
        authorHandle: typeof pData.handle === 'string' && pData.handle ? pData.handle : undefined,
        text,
        score,
        createdAt: existingSnap.exists ? toMillis(existingSnap.get('createdAt'), now) : now,
        updatedAt: now,
        up: existingSnap.exists ? toCount(existingSnap.get('up')) : 0,
        down: existingSnap.exists ? toCount(existingSnap.get('down')) : 0,
        isOwn: true,
        isFriend: false,
      };
    },

    async deleteReview(uid, placeKey) {
      const ref = db.doc(`placeReviews/${placeKey}/reviews/${uid}`);
      const snap = await ref.get();
      if (!snap.exists) return false;
      await ref.delete();
      return true;
    },

    async commitPlacedSpot(uid, previousRestaurants, placed, allBookmarks, removeBookmarkId) {
      const changed = changedDocs(placed.restaurants, previousRestaurants);
      const ops: Array<(batch: WriteBatch) => void> = changed.map((item) => (batch) => {
        batch.set(db.doc(`users/${uid}/restaurants/${item.id}`), stripUndefinedDeep(item));
      });
      if (placed.removedId) {
        ops.push((batch) => batch.delete(db.doc(`users/${uid}/restaurants/${placed.removedId}`)));
      }
      if (removeBookmarkId) {
        ops.push((batch) => batch.delete(db.doc(`users/${uid}/bookmarks/${removeBookmarkId}`)));
      }
      await commitOps(db, ops);
      const nextBookmarks = removeBookmarkId
        ? allBookmarks.filter((b) => b.id !== removeBookmarkId)
        : allBookmarks;
      await republishPublicDocs(uid, placed.restaurants, nextBookmarks);
      return placed;
    },

    async commitReorderedCategory(uid, previousRestaurants, nextRestaurants, category, allBookmarks) {
      const prevCat = previousRestaurants.filter((r) => r.category === category);
      const nextCat = nextRestaurants.filter((r) => r.category === category);
      const changed = changedDocs(nextCat, prevCat);
      const ops: Array<(batch: WriteBatch) => void> = changed.map((item) => (batch) => {
        batch.set(db.doc(`users/${uid}/restaurants/${item.id}`), stripUndefinedDeep(item));
      });
      await commitOps(db, ops);
      await republishPublicDocs(uid, nextRestaurants, allBookmarks);
    },

    async commitDeletedSpot(uid, deletedEntry, nextRestaurants, allBookmarks) {
      const prevCat = nextRestaurants.filter((r) => r.category === deletedEntry.category);
      const ops: Array<(batch: WriteBatch) => void> = [
        (batch) => batch.delete(db.doc(`users/${uid}/restaurants/${deletedEntry.id}`)),
        ...prevCat.map((item) => (batch: WriteBatch) => {
          batch.update(db.doc(`users/${uid}/restaurants/${item.id}`), {
            rankIndex: item.rankIndex,
            magicScore: item.magicScore,
          });
        }),
      ];

      let deletedReview = false;
      if (
        deletedEntry.placeId &&
        !deletedEntry.placeId.startsWith('manual_') &&
        deletedEntry.id === `${deletedEntry.placeId}__${deletedEntry.category}`
      ) {
        const reviewRef = db.doc(`placeReviews/${deletedEntry.id}/reviews/${uid}`);
        if ((await reviewRef.get()).exists) {
          ops.push((batch) => batch.delete(reviewRef));
          deletedReview = true;
        }
      }

      await commitOps(db, ops);
      await republishPublicDocs(uid, nextRestaurants, allBookmarks);
      return { deletedReview };
    },

    async createRankingSession(session: RankingSessionState) {
      await db.doc(`mcpRankingSessions/${session.id}`).set(stripUndefinedDeep(session));
    },

    async getRankingSession(uid: string, sessionId: string) {
      const snap = await db.doc(`mcpRankingSessions/${sessionId}`).get();
      if (!snap.exists) return null;
      const data = snap.data() as RankingSessionState;
      return data.uid === uid ? data : null;
    },

    async updateRankingSession(session: RankingSessionState) {
      await db.doc(`mcpRankingSessions/${session.id}`).set(stripUndefinedDeep(session));
    },

    async deleteRankingSession(uid: string, sessionId: string) {
      const ref = db.doc(`mcpRankingSessions/${sessionId}`);
      const snap = await ref.get();
      if (snap.exists && snap.get('uid') === uid) {
        await ref.delete();
      }
    },
  };
}
