import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-jelly-rules',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'profiles/bob'), { handle: 'bob', handleLower: 'bob', rankedCount: 3 });
    await setDoc(doc(db, 'profiles/bob/followers/carol'), { createdAt: 1 });
    await setDoc(doc(db, 'placeStats/p1__bars'), { sum: 8, count: 1, avg: 8 });
    await setDoc(doc(db, 'sharedLists/bob'), { ownerUid: 'bob', restaurants: [] });
    await setDoc(doc(db, 'users/bob/private/predictions'), {
      spots: { p1__bars: { score: 8.1, confidence: 'high', basis: 'Based on 3 taste-matched jelly users', raters: 3 } },
    });
    await setDoc(doc(db, 'predictionJobs/bob'), { dirtyAt: 1 });
    await setDoc(doc(db, 'prices/bgg:13'), { source: 'amazon', new: { amount: 40, currency: 'USD' }, fetchedAt: 1 });
    await setDoc(doc(db, 'priceJobs/bgg:13'), { queuedAt: 1, attempts: 0 });
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const as = (uid: string) => env.authenticatedContext(uid).firestore();

const validProfile = {
  handle: 'alice_1',
  handleLower: 'alice_1',
  displayName: 'Alice Ng',
  nameLower: 'alice ng',
  photoURL: 'https://lh3.googleusercontent.com/a/ACg8ocK-photo=s96-c',
  followingIds: ['bob'],
  rankedCount: 5,
  updatedAt: Date.now(),
};

describe('profiles/{uid}', () => {
  it('is publicly gettable and listable', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'profiles/bob')));
    await assertSucceeds(getDocs(collection(anon(), 'profiles')));
  });

  it('owner can create, update and delete a valid profile', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'profiles/alice'), validProfile));
    await assertSucceeds(updateDoc(doc(as('alice'), 'profiles/alice'), { rankedCount: 6 }));
    await assertSucceeds(deleteDoc(doc(as('alice'), 'profiles/alice')));
  });

  it('nobody else can write it', async () => {
    await assertFails(setDoc(doc(anon(), 'profiles/alice'), validProfile));
    await assertFails(setDoc(doc(as('mallory'), 'profiles/alice'), validProfile));
    await assertFails(updateDoc(doc(as('mallory'), 'profiles/bob'), { rankedCount: 0 }));
    await assertFails(deleteDoc(doc(as('mallory'), 'profiles/bob')));
  });

  it('rejects invalid fields', async () => {
    const bad: Record<string, unknown>[] = [
      { ...validProfile, notes: 'private' },
      { ...validProfile, handle: 'Alice', handleLower: 'alice' },
      { ...validProfile, handle: 'has space', handleLower: 'has space' },
      { ...validProfile, handle: 'a'.repeat(31), handleLower: 'a'.repeat(31) },
      { ...validProfile, handleLower: 'someone_else' },
      { ...validProfile, nameLower: 42 },
      { ...validProfile, nameLower: 'x'.repeat(201) },
      { ...validProfile, displayName: 'x'.repeat(201), nameLower: 'x'.repeat(201) },
      { ...validProfile, photoURL: 'x'.repeat(1001) },
      { ...validProfile, followingIds: Array.from({ length: 2001 }, (_, i) => `u${i}`) },
      { ...validProfile, followingIds: 'bob' },
      { ...validProfile, rankedCount: 1.5 },
      { ...validProfile, rankedCount: -1 },
      { ...validProfile, updatedAt: 'now' },
      { ...validProfile, displayName: null },
    ];
    for (const data of bad) {
      await assertFails(setDoc(doc(as('alice'), 'profiles/alice'), data));
    }
  });
});

describe('profile photos', () => {
  const storageURL = (uid: string, name = 'm1abc-x7y8z9.webp', host = 'https://firebasestorage.googleapis.com') =>
    `${host}/v0/b/ofek-beli-ranker.firebasestorage.app/o/profilePhotos%2F${uid}%2F${name}?alt=media&token=1f2e3d4c-aaaa-bbbb-cccc-0123456789ab`;
  const google = 'https://lh3.googleusercontent.com/a/ACg8ocK-photo=s96-c';
  const bad = [
    'https://example.com/a.png',
    'javascript:alert(1)',
    storageURL('mallory'),
    storageURL('alice', 'a.png'),
    storageURL('alice', '..%2Fx.webp'),
    storageURL('alice', 'a.webp', 'https://evil.example'),
    storageURL('alice').replace('ofek-beli-ranker.firebasestorage.app', 'other-bucket'),
    storageURL('alice') + '&extra=1',
    'https://lh3.googleusercontent.com.evil.example/a',
  ];

  it('users/{uid}.customPhotoURL must be your own uploaded file', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'users/alice'), { customPhotoURL: storageURL('alice') }));
    await assertSucceeds(setDoc(doc(as('alice'), 'users/alice'), { customPhotoURL: storageURL('alice', 'b.jpg') }));
    // The Storage emulator's host (npm run dev:emu)
    await assertSucceeds(
      setDoc(doc(as('alice'), 'users/alice'), { customPhotoURL: storageURL('alice', 'c.webp', 'http://127.0.0.1:9199') })
    );
    for (const url of [...bad, google, null]) {
      await assertFails(setDoc(doc(as('alice'), 'users/alice'), { customPhotoURL: url }));
    }
  });

  it('users/{uid}.aiNoteVisibility allows private, friends, or null and rejects other values', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'users/alice'), { aiNoteVisibility: 'private' }));
    await assertSucceeds(setDoc(doc(as('alice'), 'users/alice'), { aiNoteVisibility: 'friends' }));
    await assertSucceeds(setDoc(doc(as('alice'), 'users/alice'), { aiNoteVisibility: null }));
    for (const badVal of ['public', 'everyone', 123, true]) {
      await assertFails(setDoc(doc(as('alice'), 'users/alice'), { aiNoteVisibility: badVal }));
    }
  });

  it('profiles/{uid}.photoURL is the Google photo or your own upload', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'profiles/alice'), { ...validProfile, photoURL: google }));
    await assertSucceeds(setDoc(doc(as('alice'), 'profiles/alice'), { ...validProfile, photoURL: storageURL('alice') }));
    for (const url of bad) {
      await assertFails(setDoc(doc(as('alice'), 'profiles/alice'), { ...validProfile, photoURL: url }));
    }
  });

  it('sharedLists/{uid}.photoURL is the Google photo or your own upload', async () => {
    const list = { ownerUid: 'alice', restaurants: [] };
    await assertSucceeds(setDoc(doc(as('alice'), 'sharedLists/alice'), { ...list, photoURL: google }));
    await assertSucceeds(setDoc(doc(as('alice'), 'sharedLists/alice'), { ...list, photoURL: storageURL('alice') }));
    await assertSucceeds(setDoc(doc(as('alice'), 'sharedLists/alice'), { ...list, photoURL: null }));
    await assertSucceeds(setDoc(doc(as('alice'), 'sharedLists/alice'), list));
    for (const url of bad) {
      await assertFails(setDoc(doc(as('alice'), 'sharedLists/alice'), { ...list, photoURL: url }));
    }
  });
});

describe('profiles/{uid}/followers/{followerUid}', () => {
  it('is publicly readable', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'profiles/bob/followers/carol')));
    await assertSucceeds(getDocs(collection(anon(), 'profiles/bob/followers')));
  });

  it('only the follower can create and delete their own edge', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), 'profiles/bob/followers/alice'), { createdAt: Date.now() }));
    await assertSucceeds(deleteDoc(doc(as('alice'), 'profiles/bob/followers/alice')));
  });

  it("nobody can write someone else's follower edge", async () => {
    await assertFails(setDoc(doc(anon(), 'profiles/bob/followers/alice'), { createdAt: 1 }));
    await assertFails(setDoc(doc(as('mallory'), 'profiles/bob/followers/alice'), { createdAt: 1 }));
    await assertFails(deleteDoc(doc(as('mallory'), 'profiles/bob/followers/carol')));
    // Not even the profile owner can remove a follower edge
    await assertFails(deleteDoc(doc(as('bob'), 'profiles/bob/followers/carol')));
  });

  it('rejects self-follows, updates and invalid fields', async () => {
    await assertFails(setDoc(doc(as('bob'), 'profiles/bob/followers/bob'), { createdAt: 1 }));
    await assertFails(updateDoc(doc(as('carol'), 'profiles/bob/followers/carol'), { createdAt: 2 }));
    await assertFails(setDoc(doc(as('alice'), 'profiles/bob/followers/alice'), {}));
    await assertFails(setDoc(doc(as('alice'), 'profiles/bob/followers/alice'), { createdAt: 'now' }));
    await assertFails(setDoc(doc(as('alice'), 'profiles/bob/followers/alice'), { createdAt: 1, extra: true }));
  });
});

describe('prices/{placeId}', () => {
  it('is public to read, closed to every client write, and its job queue is private', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'prices/bgg:13')));
    await assertSucceeds(getDocs(collection(anon(), 'prices')));
    await assertFails(setDoc(doc(as('alice'), 'prices/bgg:13'), { fetchedAt: 2 }));
    await assertFails(setDoc(doc(as('alice'), 'prices/bgg:99'), { fetchedAt: 2 }));
    await assertFails(deleteDoc(doc(as('alice'), 'prices/bgg:13')));
    await assertFails(getDoc(doc(as('alice'), 'priceJobs/bgg:13')));
    await assertFails(setDoc(doc(as('alice'), 'priceJobs/bgg:99'), { queuedAt: 1 }));
  });
});

describe('placeStats/{id}', () => {
  it('is publicly readable', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'placeStats/p1__bars')));
    await assertSucceeds(getDocs(collection(anon(), 'placeStats')));
  });

  it('clients can never write it', async () => {
    const stat = { sum: 10, count: 1, avg: 10 };
    await assertFails(setDoc(doc(anon(), 'placeStats/p1__bars'), stat));
    await assertFails(setDoc(doc(as('alice'), 'placeStats/p1__bars'), stat));
    await assertFails(setDoc(doc(as('alice'), 'placeStats/p2__bars'), stat));
    await assertFails(deleteDoc(doc(as('alice'), 'placeStats/p1__bars')));
  });
});

describe('sharedLists', () => {
  it('can be opened one at a time by anyone, but never listed or queried', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'sharedLists/bob')));
    await assertFails(getDocs(collection(anon(), 'sharedLists')));
    await assertFails(getDocs(collection(as('alice'), 'sharedLists')));
    await assertFails(getDocs(collection(as('bob'), 'sharedLists')));
  });

  it('lets you create only your own list, and update only lists you own', async () => {
    const list = { ownerUid: 'alice', restaurants: [] };
    await assertFails(setDoc(doc(as('alice'), 'sharedLists/dave'), list));
    await assertSucceeds(setDoc(doc(as('alice'), 'sharedLists/alice'), list));
    await assertSucceeds(updateDoc(doc(as('alice'), 'sharedLists/alice'), { title: 'Mine' }));
    await assertFails(updateDoc(doc(as('alice'), 'sharedLists/bob'), { title: 'Hijack' }));
  });

  it('has no count limit on spots', async () => {
    const restaurants = Array.from({ length: 800 }, (_, i) => ({ name: `Spot ${i}`, rankIndex: i }));
    await assertSucceeds(setDoc(doc(as('alice'), 'sharedLists/alice'), { ownerUid: 'alice', restaurants }));
  });
});

describe('users/{uid}/restaurants and bookmarks: movies & shows', () => {
  const movie = {
    id: 'tmdb:movie:438631__movies',
    placeId: 'tmdb:movie:438631',
    name: 'Dune',
    formattedAddress: '2021 · Denis Villeneuve',
    category: 'movies',
    categories: ['movies'],
    cuisines: ['Sci-Fi', 'Adventure'],
    media: { year: 2021, poster: '/d5NXSklXo0qyIYkgV94XAgMIckC.jpg', creator: 'Denis Villeneuve' },
    initialRating: 8.4,
    elo: 1600,
    rankIndex: 0,
    magicScore: 8.4,
    comparisonsCount: 0,
  };

  it('accepts a ranked movie, a show and a saved title', async () => {
    await assertSucceeds(setDoc(doc(as('alice'), `users/alice/restaurants/${movie.id}`), movie));
    const show = { ...movie, id: 'tmdb:tv:1396__tv_shows', placeId: 'tmdb:tv:1396', category: 'tv_shows', media: { year: 2008 } };
    await assertSucceeds(setDoc(doc(as('alice'), `users/alice/restaurants/${show.id}`), show));
    const { initialRating: _r, elo: _e, rankIndex: _i, magicScore: _m, comparisonsCount: _c, ...saved } = movie;
    await assertSucceeds(setDoc(doc(as('alice'), 'users/alice/bookmarks/tmdb:movie:438631'), saved));
    const book = {
      ...movie,
      id: 'book:weir:project-hail-mary__fiction',
      placeId: 'book:weir:project-hail-mary',
      category: 'fiction',
      media: { poster: 'https://books.google.com/books/content?id=x&printsec=frontcover&img=1&zoom=1&source=gbs_api', creator: 'Andy Weir' },
    };
    await assertSucceeds(setDoc(doc(as('alice'), `users/alice/restaurants/${book.id}`), book));
    const game = {
      ...movie,
      id: 'bgg:266192__board_games',
      placeId: 'bgg:266192',
      category: 'board_games',
      media: { year: 2019, poster: 'https://cf.geekdo-images.com/w.jpg', creator: 'Elizabeth Hargrave', players: [1, 5], best: [3, 3], time: [40, 70], weight: 2.48 },
    };
    await assertSucceeds(setDoc(doc(as('alice'), `users/alice/restaurants/${game.id}`), game));
    const hotel = { ...movie, id: 'ChIJhotel__stays', placeId: 'ChIJhotel', category: 'stays', media: null, priceLevel: 4 };
    await assertSucceeds(setDoc(doc(as('alice'), `users/alice/restaurants/${hotel.id}`), hotel));
    const videoGame = { ...movie, id: 'igdb:113112__video_games', placeId: 'igdb:113112', category: 'video_games', media: { year: 2020 } };
    await assertSucceeds(setDoc(doc(as('alice'), `users/alice/restaurants/${videoGame.id}`), videoGame));
  });

  it('rejects unknown or malformed media fields', async () => {
    const bad = (media: unknown) => setDoc(doc(as('alice'), `users/alice/restaurants/${movie.id}`), { ...movie, media });
    await assertFails(bad({ year: 2021, rating: 9 }));
    await assertFails(bad({ year: '2021' }));
    await assertFails(bad({ year: 2021.5 }));
    await assertFails(bad({ poster: 'x'.repeat(201) }));
    await assertFails(bad('2021'));
    await assertFails(bad({ players: [5, 1] }));
    await assertFails(bad({ players: [1, 2, 3] }));
    await assertFails(bad({ time: [0, 30] }));
    await assertFails(bad({ weight: 6 }));
  });
});

describe('users/{uid}/restaurants and bookmarks: price ranges', () => {
  const spot = {
    id: 'ChIJpizza__restaurants',
    placeId: 'ChIJpizza',
    name: 'Pizza Place',
    formattedAddress: '1 Main St, San Francisco, CA, USA',
    category: 'restaurants',
    categories: ['restaurants'],
    cuisines: ['Pizza'],
    priceLevel: 2,
    initialRating: 7,
    rankIndex: 0,
    magicScore: 7,
    comparisonsCount: 0,
  };
  const ranked = (priceRange: unknown) =>
    setDoc(doc(as('alice'), `users/alice/restaurants/${spot.id}`), { ...spot, priceRange });
  const saved = (priceRange: unknown) => {
    const { initialRating: _r, rankIndex: _i, magicScore: _m, comparisonsCount: _c, ...bookmark } = spot;
    return setDoc(doc(as('alice'), 'users/alice/bookmarks/ChIJpizza'), { ...bookmark, priceRange });
  };

  it('accepts closed, open-ended and free ranges', async () => {
    await assertSucceeds(ranked({ currency: 'USD', start: 20, end: 30 }));
    await assertSucceeds(ranked({ currency: 'EUR', start: 100 }));
    await assertSucceeds(ranked({ currency: 'USD', start: 0, end: 10 }));
    await assertSucceeds(ranked({ currency: 'IDR', start: 150000, end: 300000 }));
    await assertSucceeds(saved({ currency: 'USD', start: 20, end: 30 }));
  });

  it('rejects malformed ranges', async () => {
    for (const write of [ranked, saved]) {
      await assertFails(write({ currency: 'usd', start: 20 }));
      await assertFails(write({ currency: 'US', start: 20 }));
      await assertFails(write({ currency: 'USD' }));
      await assertFails(write({ currency: 'USD', start: -1 }));
      await assertFails(write({ currency: 'USD', start: 30, end: 20 }));
      await assertFails(write({ currency: 'USD', start: 2e9 }));
      await assertFails(write({ currency: 'USD', start: '20' }));
      await assertFails(write({ currency: 'USD', start: 20, perPerson: true }));
      await assertFails(write('$20–30'));
    }
  });
});

describe('users/{uid}/private/predictions', () => {
  it('only the owner can read it', async () => {
    await assertSucceeds(getDoc(doc(as('bob'), 'users/bob/private/predictions')));
    await assertFails(getDoc(doc(as('alice'), 'users/bob/private/predictions')));
    await assertFails(getDoc(doc(anon(), 'users/bob/private/predictions')));
    await assertFails(getDocs(collection(as('alice'), 'users/bob/private')));
  });

  it('nobody can write it from a client, not even the owner', async () => {
    const forged = { spots: { p2__bars: { score: 10, confidence: 'high', basis: 'x', raters: 9 } } };
    await assertFails(setDoc(doc(as('bob'), 'users/bob/private/predictions'), forged));
    await assertFails(updateDoc(doc(as('bob'), 'users/bob/private/predictions'), forged));
    await assertFails(deleteDoc(doc(as('bob'), 'users/bob/private/predictions')));
    await assertFails(setDoc(doc(as('alice'), 'users/alice/private/predictions'), forged));
    await assertFails(setDoc(doc(as('alice'), 'users/bob/private/predictions'), forged));
  });

  it('other docs under private/ stay closed', async () => {
    await assertFails(setDoc(doc(as('bob'), 'users/bob/private/other'), { a: 1 }));
    await assertFails(getDoc(doc(as('bob'), 'users/bob/private/other')));
  });
});

describe('predictionJobs/{uid}', () => {
  it('is server-only', async () => {
    await assertFails(getDoc(doc(as('bob'), 'predictionJobs/bob')));
    await assertFails(setDoc(doc(as('bob'), 'predictionJobs/bob'), { dirtyAt: 2 }));
    await assertFails(getDocs(collection(anon(), 'predictionJobs')));
  });
});

describe('feedback/{id}', () => {
  const diagnostics = {
    appVersion: '3.4.0',
    build: 'abc',
    platform: 'iPhone',
    userAgent: 'Mozilla/5.0',
    viewport: '390×844',
    standalone: false,
    group: 'Eat',
    list: 'Restaurants',
  };
  const valid = () => ({ kind: 'idea', message: 'More lists please', diagnostics, createdAt: serverTimestamp() });

  it('anyone can create a valid one, signed out without a uid and signed in with their own', async () => {
    await assertSucceeds(addDoc(collection(anon(), 'feedback'), valid()));
    await assertSucceeds(addDoc(collection(anon(), 'feedback'), { ...valid(), kind: 'bug', contact: 'me@x.com' }));
    await assertSucceeds(addDoc(collection(as('alice'), 'feedback'), { ...valid(), uid: 'alice' }));
  });

  it('checks the uid', async () => {
    await assertFails(addDoc(collection(anon(), 'feedback'), { ...valid(), uid: 'alice' }));
    await assertFails(addDoc(collection(as('alice'), 'feedback'), valid()));
    await assertFails(addDoc(collection(as('alice'), 'feedback'), { ...valid(), uid: 'bob' }));
    await assertFails(addDoc(collection(as('alice'), 'feedback'), { ...valid(), uid: null }));
  });

  it('rejects bad fields', async () => {
    const bad: Record<string, unknown>[] = [
      { ...valid(), kind: 'rant' },
      { ...valid(), message: '' },
      { ...valid(), message: 'a'.repeat(4001) },
      { ...valid(), contact: '' },
      { ...valid(), contact: null },
      { ...valid(), contact: 'a'.repeat(201) },
      { ...valid(), createdAt: Date.now() },
      { ...valid(), issueNumber: 1 },
      { ...valid(), diagnostics: { ...diagnostics, extra: 'x' } },
      { ...valid(), diagnostics: { ...diagnostics, userAgent: 'a'.repeat(501) } },
      { ...valid(), diagnostics: { ...diagnostics, standalone: 'no' } },
      { kind: 'idea', message: 'hi', createdAt: serverTimestamp() },
    ];
    for (const data of bad) await assertFails(addDoc(collection(anon(), 'feedback'), data));
    await assertSucceeds(addDoc(collection(anon(), 'feedback'), { ...valid(), message: 'a'.repeat(4000) }));
  });

  it('cannot be read, updated or deleted, even by its sender', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'feedback/f1'), { ...valid(), uid: 'alice' });
      await setDoc(doc(ctx.firestore(), 'feedbackLimits/daily'), { day: '2026-10-25', count: 1 });
    });
    await assertFails(getDoc(doc(as('alice'), 'feedback/f1')));
    await assertFails(getDocs(collection(anon(), 'feedback')));
    await assertFails(updateDoc(doc(as('alice'), 'feedback/f1'), { message: 'edited' }));
    await assertFails(deleteDoc(doc(as('alice'), 'feedback/f1')));
    await assertFails(getDoc(doc(anon(), 'feedbackLimits/daily')));
    await assertFails(setDoc(doc(anon(), 'feedbackLimits/daily'), { day: '2026-10-25', count: 0 }));
  });
});

describe('placeReviews/{placeKey}/reviews/{uid}', () => {
  const KEY = 'p1__bars';
  const review = () => ({ text: 'Great cocktails', score: 8.4, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `users/alice/restaurants/${KEY}`), { name: 'Bar', initialRating: 8, rankIndex: 0, magicScore: 8.4 });
      await setDoc(doc(db, 'users/alice/restaurants/manual_x__bars'), { name: 'Mine', initialRating: 8, rankIndex: 1, magicScore: 7 });
      await setDoc(doc(db, `placeReviews/${KEY}/reviews/bob`), { text: 'Fine', score: 6, createdAt: 1, updatedAt: 1 });
    });
  });

  it('is publicly readable and listable', async () => {
    await assertSucceeds(getDoc(doc(anon(), `placeReviews/${KEY}/reviews/bob`)));
    await assertSucceeds(getDocs(collection(anon(), `placeReviews/${KEY}/reviews`)));
  });

  it('the author can create, edit and delete their review of a spot they ranked', async () => {
    const ref = doc(as('alice'), `placeReviews/${KEY}/reviews/alice`);
    await assertSucceeds(setDoc(ref, review()));
    await assertSucceeds(updateDoc(ref, { text: 'Even better', updatedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(ref));
  });

  it("nobody can write someone else's review", async () => {
    await assertFails(setDoc(doc(anon(), `placeReviews/${KEY}/reviews/alice`), review()));
    await assertFails(setDoc(doc(as('mallory'), `placeReviews/${KEY}/reviews/alice`), review()));
    await assertFails(updateDoc(doc(as('mallory'), `placeReviews/${KEY}/reviews/bob`), { text: 'x', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(as('mallory'), `placeReviews/${KEY}/reviews/bob`)));
  });

  it('needs the spot ranked, with its current score', async () => {
    await assertFails(setDoc(doc(as('alice'), 'placeReviews/p2__bars/reviews/alice'), review()));
    await assertFails(setDoc(doc(as('alice'), `placeReviews/${KEY}/reviews/alice`), { ...review(), score: 9.9 }));
    await assertFails(setDoc(doc(as('alice'), 'placeReviews/manual_x__bars/reviews/alice'), { ...review(), score: 7 }));
    await assertFails(setDoc(doc(as('alice'), `placeReviews/${KEY}`), { text: 'parent' }));
  });

  it('rejects bad fields and timestamps', async () => {
    const ref = doc(as('alice'), `placeReviews/${KEY}/reviews/alice`);
    const bad: Record<string, unknown>[] = [
      { ...review(), text: '' },
      { ...review(), text: '  padded  ' },
      { ...review(), text: 'x'.repeat(2001) },
      { ...review(), text: 42 },
      { ...review(), score: '8.4' },
      { ...review(), name: 'Alice' },
      { ...review(), createdAt: Date.now() },
      { ...review(), updatedAt: Date.now() },
      { text: 'ok', score: 8.4, updatedAt: serverTimestamp() },
    ];
    for (const data of bad) await assertFails(setDoc(ref, data));
    await assertSucceeds(setDoc(ref, { ...review(), text: 'x'.repeat(2000) }));
    // createdAt can't be rewritten on update, and updatedAt must move
    await assertFails(setDoc(ref, review()));
    await assertFails(updateDoc(ref, { text: 'edit' }));
  });
  it('keeps vote counts server-only: not on create, untouched by edits', async () => {
    const ref = doc(as('alice'), `placeReviews/${KEY}/reviews/alice`);
    await assertFails(setDoc(ref, { ...review(), up: 5, down: 0 }));
    await assertSucceeds(setDoc(ref, review()));
    await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), `placeReviews/${KEY}/reviews/alice`), { up: 2, down: 1 }));
    await assertSucceeds(updateDoc(ref, { text: 'Edited', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { text: 'Edited', up: 99, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(ref, { text: 'Edited', down: 0, updatedAt: serverTimestamp() }));
  });
});

describe('placeReviews/{placeKey}/reviews/{author}/votes/{voter}', () => {
  const KEY = 'p1__bars';
  const vote = (value: unknown = 1) => ({ value, updatedAt: serverTimestamp() });
  const ref = (who: string, author = 'bob', voter = who) => doc(as(who), `placeReviews/${KEY}/reviews/${author}/votes/${voter}`);

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `placeReviews/${KEY}/reviews/bob`), { text: 'Fine', score: 6, createdAt: 1, updatedAt: 1 });
      await setDoc(doc(db, `placeReviews/${KEY}/reviews/bob/votes/carol`), { value: 1, updatedAt: 1 });
    });
  });

  it('a signed-in voter can vote, switch, and take it back', async () => {
    await assertSucceeds(setDoc(ref('alice'), vote(1)));
    await assertSucceeds(setDoc(ref('alice'), vote(-1)));
    await assertSucceeds(getDoc(ref('alice')));
    await assertSucceeds(deleteDoc(ref('alice')));
  });

  it('votes are private and only your own', async () => {
    await assertFails(getDoc(ref('alice', 'bob', 'carol')));
    await assertFails(getDocs(collection(as('alice'), `placeReviews/${KEY}/reviews/bob/votes`)));
    await assertFails(getDoc(doc(anon(), `placeReviews/${KEY}/reviews/bob/votes/carol`)));
    await assertFails(setDoc(ref('alice', 'bob', 'carol'), vote()));
    await assertFails(deleteDoc(ref('alice', 'bob', 'carol')));
    await assertFails(setDoc(doc(anon(), `placeReviews/${KEY}/reviews/bob/votes/anon`), vote()));
  });

  it('not on your own review, nor on a review that does not exist', async () => {
    await assertFails(setDoc(ref('bob'), vote()));
    await assertFails(setDoc(ref('alice', 'nobody'), vote()));
  });

  it('rejects bad values and fields', async () => {
    for (const data of [vote(2), vote(0), vote('1'), { value: 1 }, { value: 1, updatedAt: Date.now() }, { ...vote(), extra: true }]) {
      await assertFails(setDoc(ref('alice'), data));
    }
  });
});
