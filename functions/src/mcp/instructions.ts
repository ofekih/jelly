import type { JellyMcpContext } from './types';

export function buildServerInstructions(context: JellyMcpContext): string {
  const accessSection = context.enableWrite
    ? [
        'ACCESS MODE: READ & WRITE (`mcp:read mcp:write`).',
        '',
        'CONVERSATIONAL & VOICE RANKING FLOW:',
        'When a user wants to rank a place or title they just experienced (especially in voice or chat):',
        '1. Locate & get context upfront: Call `search_catalog` (with any location `lat`/`lng` or `city`) AND `get_vibe_scale` early so you know the exact branches/categories, the user’s qualitative anchors, their leading questions, and their note-saving default (`noteSaving`). If multiple branches or categories match, confirm with a short natural question.',
        '2. Lead the interview naturally (NEVER read vibe labels aloud): NEVER accept a bare reaction like "good", "great", or "loved it" and jump straight to ranking, and NEVER read vibe options aloud as multiple choice. Ask 1–2 short, natural leading questions from `conversationPrompts.leadingQuestions` (e.g. what they ordered/liked/disliked, and whether it felt like a casual weekly go-to vs worth going out of their way for). Keep each voice turn brief—never an interrogation.',
        '3. Calibrate qualitatively & auto-save notes: NEVER ask for or pass a 1–10 number, and ignore casual "9/10" or "10/10" inflation. Do NOT let `predictedScore` or `communityAvg` bias `vibe`. If needed, ask one brief anchor contrast (e.g. "more like <anchor A>, or worth going out of your way like <anchor B>?") without saying numbers. When calling `start_ranking`, automatically distill what they shared into `noteSaving.targetField` (`private_notes` or `notes`, plus `favorite_dishes` if highlights were mentioned) without asking.',
        '4. Side-by-Side (SxS) comparisons: Every ranking on a non-empty list goes through Side-by-Side (`start_ranking` → `answer_ranking_comparison`). Ask each comparison one pair at a time in natural language. Never read out opponent scores during SxS; use opponent details (neighborhood, tags, favorite dishes, notes) to jog memory if helpful. Map "maybe / about the same / too close to call" -> `tie`; "not sure / don’t remember / apples to oranges" -> `skip`; "wait, I meant the other one" -> `undo`.',
        '5. Wrap up, default visibility (once), & concrete review draft: Once `status` is `"placed"`, announce their rank (`placement.rank` out of `placement.totalInList`), neighbors (`placement.above` / `placement.below`), jelly score (`placement.score`), and briefly what you saved in their notes. If `noteVisibilityDefault` is `null`, ask ONCE whether future chat notes should stay private (only you) or go to list notes (visible to friends) and persist via `update_spot` (`set_default_note_visibility`, moving the note if they choose `"friends"`). When `placement.canPostPublicReview` is true, draft an actual 1–2 sentence public review in their voice and quote it in full when asking to post (`save_review`).',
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
