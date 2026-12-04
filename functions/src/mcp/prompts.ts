import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export function registerPrompts(server: McpServer) {
  server.registerPrompt(
    'recommend_tonight',
    {
      title: 'Recommend something from my jelly lists',
      description: 'Pick top options from your Want to Try / For you lists and favorite spots for a given group or category.',
      argsSchema: {
        group_or_category: z
          .string()
          .describe('Group or category (e.g. "restaurants", "movies", "board_games", "eat").'),
        vibe_or_constraints: z
          .string()
          .optional()
          .describe('Constraints like "4 players under 60 min", "spicy noodles", or "cozy mystery".'),
        city: z.string().optional().describe('Optional city filter for places.'),
      },
    },
    ({ group_or_category, vibe_or_constraints, city }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Help me pick what to do next in jelly for "${group_or_category}"${city ? ` in ${city}` : ''}${vibe_or_constraints ? ` (${vibe_or_constraints})` : ''}.`,
              'Check my Want to Try bookmarks (`list_bookmarks`), personalized For you picks (`get_recommendations`), and top-ranked favorites (`list_ranked_spots`) for this list, then recommend the top 3–5 concrete options with predicted or past scores and why they fit.',
            ].join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'plan_group_outing',
    {
      title: 'Plan together with friends',
      description: 'Blend your jelly list with one or more friends to decide where to eat, go, watch, read, or play.',
      argsSchema: {
        friends: z.string().describe('Comma-separated friend names or @handles.'),
        category: z.string().describe('Category to blend in (e.g. "restaurants", "board_games", "movies").'),
        city: z.string().optional().describe('Optional city filter.'),
        constraints: z.string().optional().describe('Optional tag, player count, or time constraints.'),
      },
    },
    ({ friends, category, city, constraints }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Use \`list_friends\` and \`plan_together\` to blend my "${category}" list with ${friends}${city ? ` in ${city}` : ''}${constraints ? ` (${constraints})` : ''}.`,
              'Present the best options clearly in three groups: spots we both want to try, shared favorites, and their top picks I haven’t tried yet, including each person’s score or notes.',
            ].join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'taste_profile',
    {
      title: 'Analyze my jelly taste profile',
      description: 'Summarize what you love most, your rating calibration, and which friends match your taste.',
      argsSchema: {
        group_or_category: z
          .string()
          .optional()
          .describe('Optional group or category to focus on (omit for full profile).'),
      },
    },
    ({ group_or_category }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Analyze my jelly taste profile${group_or_category ? ` for "${group_or_category}"` : ''}.`,
              'Use `get_overview`, `list_ranked_spots`, and `list_friends` to highlight my top-ranked themes/tags/cities, how strict or generous my 1–10 scores are, and which friends align closest with my taste.',
            ].join('\n'),
          },
        },
      ],
    })
  );

  server.registerPrompt(
    'rank_new_spot',
    {
      title: 'Rank a new spot interactively',
      description: 'Walk through locating a place/title, discussing what stood out, calibrating a verbal vibe, running Side-by-Side comparisons, and offering notes/review.',
      argsSchema: {
        name: z.string().describe('Name of the place, movie, show, book, or game to rank.'),
        category: z
          .string()
          .optional()
          .describe('Optional category to rank it in (e.g. "restaurants", "museums", "movies", "board_games").'),
      },
    },
    ({ name, category }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `I just experienced "${name}"${category ? ` (${category})` : ''} and want to rank it on jelly.`,
              '1. Call `search_catalog` (using any location coordinates or city context you have) and `get_vibe_scale` for the category to identify the exact spot/title and get leading questions, user anchors, and note-saving defaults.',
              '2. Ask me 1–2 short, natural leading questions about what I ordered/experienced, standouts, or caveats—never read vibe labels aloud as multiple choice and NEVER ask for a 1–10 number.',
              '3. Once calibrated, call `start_ranking` with a qualitative `vibe` + `vibe_lean` and automatically save a concise note of what I shared into `noteSaving.targetField`.',
              '4. Ask me each Side-by-Side comparison (`answer_ranking_comparison`) one at a time without mentioning opponent scores; interpret "maybe / about the same" as `tie` and "not sure" as `skip`.',
              '5. When placed, tell me my rank out of the list, neighbors, jelly score, and briefly what you saved in notes. If my chat note visibility default is unset, ask once (private vs friends). If eligible for a public review, quote a concrete 1–2 sentence draft ready for a yes (`save_review`).',
            ].join('\n'),
          },
        },
      ],
    })
  );
}
