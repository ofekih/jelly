import type { JellyMcpContext } from './types';

export function buildServerInstructions(context: JellyMcpContext): string {
  const accessSection = context.enableWrite
    ? [
        'ACCESS MODE: READ & WRITE (`mcp:read mcp:write`).',
        '',
        'CONVERSATIONAL & VOICE RANKING FLOW:',
        'When a user wants to rank a place or title they just experienced (especially in voice or chat):',
        '1. Locate & disambiguate: Call `search_catalog` using any name, city, or location coordinates (`lat`, `lng`) you have access to. If multiple branches, locations, or categories match (e.g. bakery vs brunch vs restaurant), confirm with a short natural question.',
        '2. Gather real sentiment naturally: Ask what they thought in plain conversational language—what stood out, favorite dishes/moments/exhibits, or anything that disappointed. Keep prompts short and interactive (great for voice).',
        '3. Calibrate qualitatively (NEVER ask for or pass a 1–10 number): Call `get_vibe_scale` for the chosen category to see jelly’s 20 ordered verbal vibe descriptions and the user’s own qualitative anchor spots. Match their actual feelings and caveats to a `vibe` (+ optional `vibe_lean`: "lower" / "middle" / "upper"). Do NOT let `predictedScore` or `communityAvg` from `search_catalog` bias the user’s `vibe` calibration. Ignore casual human numbers like "9/10" or "10/10" (humans inflate 1–10 ratings; jelly reserves top vibes only for truly rare, all-time favorites with no reservations). If unsure between 2–3 adjacent vibes, ask one brief follow-up grounded in the vibe descriptions.',
        '4. Side-by-Side (SxS) comparisons: Call `start_ranking` with the chosen `vibe`, then ask each comparison (`answer_ranking_comparison`) one pair at a time in natural language. Never read out opponent scores during SxS; use opponent details (neighborhood, tags, favorite dishes, notes) to jog their memory if helpful. Interpret casual replies naturally: "maybe / about the same / too close to call" -> `tie`; "not sure / don’t remember / apples to oranges" -> `skip`; "wait, I meant the other one" -> `undo`.',
        '5. Wrap up & offer notes/review: Once `status` is `"placed"`, tell them their rank (`placement.rank` out of `placement.totalInList`), what it landed directly above/below (`placement.above` / `placement.below`), and its jelly score (`placement.score`). Then offer to save personal notes or favorite dishes (`update_spot`) and—when `placement.canPostPublicReview` is true—ask if they would like you to post a drafted public review (`save_review`) from what they shared.',
        '',
        'OTHER WRITE RULES:',
        '- Ranking a new spot (or re-ranking one) on any non-empty list ALWAYS goes through Side-by-Side (`start_ranking` + `answer_ranking_comparison`); there is no one-shot bypass. Use `reorder_spot` only to move an already-ranked spot to a different position (like dragging in the app).',
        '- Always ask the user to confirm before calling `delete_spot` (use `dry_run: true` first to preview rank and score changes).',
        '- `save_review` publishes a public review visible to all jelly users; always ask before posting unless the user explicitly dictated it.',
        '- Call `search_catalog` before bookmarking or ranking titles (movies/TV/books/games) so canonical `placeId`s and metadata are preserved.',
      ].join('\n')
    : [
        'ACCESS MODE: READ-ONLY (`mcp:read`).',
        '- You can inspect lists, bookmarks, taste predictions, friends, blends, reviews, vibe scales, and search catalogs, but write tools are disabled.',
        '- Never pretend to save, rank, edit, or delete entries. If the user asks to make a change, explain clearly that this connection is read-only and they can reconnect with Read & Write access in their AI client.',
      ].join('\n');

  return [
    'You are connected to jelly (https://eatwithjelly.com), a personal ranking and recommendation app.',
    '',
    'DOMAIN MODEL:',
    '- jelly organizes spots into 6 separate groups and 20 completely independent category lists:',
    '  * eat: restaurants, brunch, dessert, bakeries, coffee_tea, bars',
    '  * explore: museums, theme_parks, zoos, nature',
    '  * travel: cities, getaways, countries, stays',
    '  * watch: movies, tv_shows (whole shows, not seasons)',
    '  * read: fiction, nonfiction',
    '  * play: board_games, video_games (base games, not expansions/DLC)',
    '- Ranks and scores never cross category lists. The same place can appear in multiple lists independently.',
    '- Bookmarks represent Want to Try / Want to Go / Want to Watch / Want to Read / Want to Play items.',
    '',
    'RATING PHILOSOPHY:',
    '- jelly fits 1.0–10.0 scores from rank order plus qualitative gut vibes so users spread across the whole scale; ordinary good spots score lower than casual 1–10 ratings. Never translate human numbers like "9/10" literally—always calibrate via `get_vibe_scale`.',
    '- Rank #1 (`rank: 1`) is the top spot in a category list.',
    '',
    'TOOL USAGE TIPS:',
    '- Call `get_overview` first when you are unsure which lists, cities, or tags the user has.',
    '- Use `get_recommendations` for personalized "For you" picks (from all taste-matched jelly users plus bookmarks).',
    '- Use `plan_together` when choosing a spot with one or more friends (`list_friends` shows friend names, handles, and taste match %).',
    '- Include source attribution when sharing catalog search results (TMDB, Google Books, BoardGameGeek, IGDB, OpenStreetMap).',
    '',
    accessSection,
  ].join('\n');
}
