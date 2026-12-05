import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, ExternalLink, MessageCircleHeart, Scale, Sparkles, Swords } from 'lucide-react';
import { JellyBeanIcon } from '../components/JellyBeanIcon';
import { AI_CLIENT_GUIDES, AI_TRY_PROMPTS, CLAUDE_DIRECTORY_URL, MCP_SERVER_URL, buildCursorInstallHref, type AiClientId } from '../lib/mcpGuide';
import { RATING_TIERS } from '../lib/ratingTiers';
import { CATEGORY_EMOJI, CATEGORY_LABEL, GROUP_CATEGORIES } from '../types';
import { BucketsDemo } from './demos/BucketsDemo';
import { ScoreDemo } from './demos/ScoreDemo';
import { SpectrumDemo } from './demos/SpectrumDemo';
import { SxSDemo } from './demos/SxSDemo';
import { TasteDemo } from './demos/TasteDemo';
import { PoweredByBgg } from '../components/PosterThumb';
import { Callout, Nerd, Section, Tex } from './ui';

const TOC = [
  { id: 'premise', label: 'Why jelly' },
  { id: 'gut', label: 'Gut feeling' },
  { id: 'sxs', label: 'Side-by-side' },
  { id: 'score', label: 'The score' },
  { id: 'friends', label: 'Taste match' },
  { id: 'ai', label: 'Gemini & Claude' },
  { id: 'name', label: 'The name' },
  { id: 'us', label: 'Who we are' },
  { id: 'free', label: 'Why it’s free' },
  { id: 'feedback', label: 'Feedback' },
];

const FREE_STATS = [
  { value: '$0', label: 'for you' },
  { value: '<$50', label: 'a year to run' },
  { value: '0', label: 'ads or data sold' },
];

const STEPS = [
  { icon: Sparkles, title: 'Gut feeling', body: 'One quick tap on a spectrum: roughly how good was it?' },
  { icon: Swords, title: 'Side-by-side', body: 'A handful of “this or that?” questions pin down its place in your list.' },
  { icon: Scale, title: 'Score', body: 'Your order becomes 1–10 scores that stay true to how good things felt.' },
];

/** Tier shares of the bar (see Step 1); "how often" averages MovieLens, Letterboxd and BeerAdvocate */
const SHARE_ROWS = [
  { label: 'How often', values: [11, 20, 26, 31, 12] },
  { label: 'Plain line', values: [33, 22, 17, 14, 13] },
  { label: 'jelly’s bar', values: RATING_TIERS.map((t) => t.barShare), bold: true },
];

const GROUPS: Array<{ key: keyof typeof GROUP_CATEGORIES; name: string }> = [
  { key: 'eat', name: 'Eat' },
  { key: 'explore', name: 'Explore' },
  { key: 'travel', name: 'Travel' },
  { key: 'watch', name: 'Watch' },
  { key: 'read', name: 'Read' },
  { key: 'play', name: 'Play' },
];

const A: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    className="font-semibold text-jade-700 underline decoration-jade-300 underline-offset-2 hover:decoration-jade-600 dark:text-jade-300 dark:decoration-jade-700"
  >
    {children}
  </a>
);

const AboutAiSetupCard: React.FC = () => {
  const [selectedApp, setSelectedApp] = useState<AiClientId>('claude');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPromptIdx, setCopiedPromptIdx] = useState<number | null>(null);
  const activeGuide = AI_CLIENT_GUIDES.find((g) => g.id === selectedApp) ?? AI_CLIENT_GUIDES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(MCP_SERVER_URL);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopyPrompt = async (prompt: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPromptIdx(idx);
      setTimeout(() => setCopiedPromptIdx((cur) => (cur === idx ? null : cur)), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70 space-y-4">
      <div className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          1. Copy your jelly link
        </div>
        <div className="flex items-center gap-2">
          <code className="flex-1 min-w-0 truncate rounded-xl border border-zinc-200/80 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200">
            {MCP_SERVER_URL}
          </code>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-jade-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-jade-700 dark:bg-jade-500 dark:text-jade-950 cursor-pointer"
          >
            {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedUrl ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="space-y-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          2. Add it to your assistant
        </div>
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
          {AI_CLIENT_GUIDES.map((guide) => (
            <button
              key={guide.id}
              type="button"
              onClick={() => setSelectedApp(guide.id)}
              className={`rounded-lg py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                guide.id === selectedApp
                  ? 'bg-white text-zinc-900 shadow-2xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              {guide.label}
            </button>
          ))}
        </div>
        <ol className="list-decimal space-y-1.5 pl-4 text-sm text-zinc-600 dark:text-zinc-300">
          {activeGuide.steps.map((step, i) => (
            <li key={i}>
              {step.before}
              <b className="font-semibold text-zinc-900 dark:text-zinc-100">{step.highlight}</b>
              {step.after}
            </li>
          ))}
        </ol>
        {selectedApp === 'claude' && (
          <a
            href={CLAUDE_DIRECTORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-jade-600 px-4 py-2 text-xs font-semibold text-white hover:bg-jade-700 dark:bg-jade-500 dark:text-jade-950 transition-colors"
          >
            Open in Claude Directory <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
        {selectedApp === 'cursor' && (
          <a
            href={buildCursorInstallHref(MCP_SERVER_URL)}
            className="inline-flex items-center gap-1.5 rounded-full border border-jade-300 bg-white px-4 py-2 text-xs font-semibold text-jade-700 hover:border-jade-500 dark:border-jade-800 dark:bg-zinc-950 dark:text-jade-300"
          >
            One-click install in Cursor <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      <div className="border-t border-zinc-100 pt-3 dark:border-zinc-800">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-2">
          Try saying
        </div>
        <div className="flex flex-wrap gap-1.5">
          {AI_TRY_PROMPTS.map((prompt, idx) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void handleCopyPrompt(prompt, idx)}
              className="inline-flex items-center gap-1.5 rounded-2xl sm:rounded-full text-left border border-zinc-200/80 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-700 hover:border-jade-400 hover:text-jade-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-jade-600 dark:hover:text-jade-300 transition-colors cursor-pointer"
            >
              <span>“{prompt}”</span>
              <span className="shrink-0 text-[11px] font-semibold text-zinc-400">
                {copiedPromptIdx === idx ? 'Copied' : 'Copy'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export const AboutPage: React.FC = () => (
  <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
    <main className="mx-auto max-w-2xl px-4 pb-20 pt-6 sm:pt-10">
      <a href="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
        <ArrowLeft className="h-4 w-4" /> Back to jelly
      </a>

      {/* Hero */}
      <header className="mt-8">
        <div className="flex items-center gap-3">
          <JellyBeanIcon size={52} />
          <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">About jelly</h1>
        </div>
        <p className="mt-5 text-lg leading-relaxed text-zinc-600 dark:text-zinc-300">
          jelly ranks the restaurants, sights and places you've been (and the movies, shows, books and games you've loved) by
          having you <b>compare</b> them, not{' '}
          <b>score</b> them. This page explains why, and how the math works, with live demos running jelly's real
          ranking code.
        </p>
        <nav className="mt-6 flex flex-wrap gap-1.5" aria-label="Sections">
          {TOC.map((t) => (
            <a
              key={t.id}
              href={`#${t.id}`}
              className="rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-semibold text-zinc-600 hover:border-jade-400 hover:text-jade-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:text-jade-300"
            >
              {t.label}
            </a>
          ))}
        </nav>
      </header>

      <Section id="premise" eyebrow="The premise" title="People are bad at scoring and good at choosing">
        <p>
          Ask someone to rate last night's dinner from 1 to 10 and the number depends on their mood, what they ate last
          week, and how generous they feel. Ask whether it was better than their favourite taco place and they'll
          answer instantly and stick to it. That's why every review site drifts toward 4.3 stars: the scores stop
          meaning anything.
        </p>
        <p>
          Ranking by side-by-side comparisons fixes that. Doing it well, though, means avoiding a few traps.
        </p>

        <h3 className="pt-2 text-lg font-bold text-zinc-900 dark:text-zinc-100">Trap 1: rigid buckets</h3>
        <p>
          A common approach is to first make you sort a place into <i>bad</i>, <i>okay</i> or <i>good</i>, give each
          bucket a fixed score range (say good = 6.7–10), and only then compare it with the rest of that bucket. Koren
          (Ofek's brother) spotted the contradiction: the premise is that people are bad at scoring, yet the very
          first step asks them to score, and a place can never leave its bucket no matter how the comparisons go.
        </p>
        <p>
          The bottom of “good” is probably better than the top of “okay”. That's the whole premise. In jelly, the
          comparisons are the source of truth for the order. A gut feeling only decides where the questions start.
        </p>

        <h3 className="pt-2 text-lg font-bold text-zinc-900 dark:text-zinc-100">Trap 2: not enough granularity</h3>
        <p>
          Fixed buckets also flatten very different lists into the same shape. Picture two people who each call six
          places “good”:
        </p>
        <BucketsDemo />
        <p>
          This hurts most when you've only ranked a handful of places, and most people in any app have only ranked a
          handful. It never fully goes away, either.
        </p>

        <h3 className="pt-2 text-lg font-bold text-zinc-900 dark:text-zinc-100">Trap 3: apples vs. espresso</h3>
        <p>
          A great espresso bar and a great steakhouse shouldn't compete for the same spot. jelly keeps a separate,
          independently ranked list for each kind of place (or title), in six groups:
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <div key={g.key} className="rounded-2xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900/70">
              <div className="font-display text-sm font-bold text-zinc-900 dark:text-zinc-100">{g.name}</div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {GROUP_CATEGORIES[g.key].map((c) => (
                  <span key={c} className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11.5px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    {CATEGORY_EMOJI[c]} {CATEGORY_LABEL[c]}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p>
          Ranks, scores, comparisons and friends' averages never cross lists. The same place can still show up in
          more than one, like a café in both Coffee & Tea and Brunch, ranked separately in each.
        </p>

        <h3 className="pt-2 text-lg font-bold text-zinc-900 dark:text-zinc-100">Trap 4: one person's 7 is another's 9</h3>
        <p>
          Some people never give out anything above an 8; others hand out 9s freely. Averaging their raw numbers mixes
          two different scales. jelly compares people relative to their own scale (more on that{' '}
          <A href="#friends">below</A>).
        </p>
      </Section>

      <Section id="how" eyebrow="The method" title="Three steps, one source of truth">
        <div className="grid gap-2 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <div key={s.title} className="relative rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/70">
              <div className="flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-full bg-jade-100 text-jade-700 dark:bg-jade-900/70 dark:text-jade-300">
                  <s.icon className="h-4 w-4" />
                </span>
                <span className="text-[11px] font-bold text-zinc-400">STEP {i + 1}</span>
              </div>
              <div className="mt-2 font-display font-bold text-zinc-900 dark:text-zinc-100">{s.title}</div>
              <div className="mt-1 text-[13.5px] leading-snug">{s.body}</div>
              {i < STEPS.length - 1 && (
                <ArrowRight className="absolute -right-3.5 top-1/2 z-10 hidden h-5 w-5 -translate-y-1/2 text-zinc-300 dark:text-zinc-600 sm:block" />
              )}
            </div>
          ))}
        </div>
        <Callout>
          Comparisons decide the <span className="text-jade-600 dark:text-jade-400">order</span>. Gut feelings decide
          how that order maps to <span className="text-jade-600 dark:text-jade-400">numbers</span>.
        </Callout>
      </Section>

      <Section id="gut" eyebrow="Step 1" title="A gut feeling, not a score">
        <p>
          When you add a place, jelly asks one rough question: how did it feel? You answer on a spectrum of five
          tiers, Skip, Mid, Good, Great and Incredible, each with words instead of digits. It doesn't need to be
          precise. Its main job is to tell the side-by-side search where to start looking.
        </p>
        <SpectrumDemo />
        <p>
          The bar isn't a straight 1–10 line: each tier's width matches how often people actually feel that way. We
          looked at about 12 million ratings from people logging everything they tried (MovieLens and Letterboxd for
          films, BeerAdvocate for beer), matched their star levels to jelly's words, and sized the tiers to fit.
          “Really liked it” and “Great” come up most, so Good and Great get the most room. Incredible is rare, so it
          gets the least. A plain 1–10 line would hand a third of the bar to Skip.
        </p>
        <p>
          The labels are deliberately <b>calibrated low</b>. “Loved it” sits near the Great/Incredible boundary, and
          “Flawless · Literally nothing could be improved” is reserved for 9.8 and up. Every scale gets inflated over
          time; starting the words low pushes you to use the whole range.
        </p>
        <Nerd>
          <p>
            Each tier's share of the bar is <Tex>{String.raw`\tfrac34`}</Tex> how often people feel that way plus{' '}
            <Tex>{String.raw`\tfrac14`}</Tex> its share of a plain 1–10 line, so even rare tiers stay easy to tap:
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-[12.5px] tabular-nums">
              <thead>
                <tr className="text-[11px] text-zinc-400">
                  <th />
                  {RATING_TIERS.map((t) => (
                    <th key={t.name} className={`px-0.5 pb-1 font-semibold ${t.zoneClass}`}>
                      {t.name === 'Incredible' ? 'Incred.' : t.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SHARE_ROWS.map((row) => (
                  <tr key={row.label} className={row.bold ? 'font-bold text-zinc-900 dark:text-zinc-100' : ''}>
                    <td className="py-0.5 pr-2 text-left">{row.label}</td>
                    {row.values.map((v, i) => (
                      <td key={i} className="px-0.5">
                        {v}%
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Within a tier, the bar is a straight line between the tier's start and end ratings. That puts 5.0 in the
            middle of Mid, and gives the Great tier (1.3 points of rating) more than a quarter of the bar. Prefer a
            straight line? Settings has a linear-scale switch.
          </p>
        </Nerd>
      </Section>

      <Section id="sxs" eyebrow="Step 2" title="Side-by-side: binary search with a belief">
        <p>
          A list of <Tex>n</Tex> places has <Tex>n+1</Tex> gaps, and the new place belongs in one of them. jelly keeps a
          probability for every gap. Your gut feeling sets the starting guess (gaps next to places with similar scores
          get more weight), and each question goes to roughly the <b>median</b> of the current belief, the comparison that
          splits the remaining probability about in half. Every answer shifts the belief toward one side: strongly when the two
          places are far apart, gently when they're close, because that's where people waver. One slip can't lock the
          true spot out; later answers pull it back.
        </p>
        <SxSDemo />
        <p>A few details make the questions easier to answer and the result more trustworthy:</p>
        <ul className="list-disc space-y-1.5 pl-5 marker:text-jade-500">
          <li>
            <b>Like vs. like.</b> “Is this ramen better than that ramen?” is easier than ramen vs. barbecue. When it
            can, jelly picks an opponent with the same cuisine (or museum type, or country), and before finishing it
            checks the nearest same-cuisine place above and below unless it's already 97% sure of that order.
          </li>
          <li>
            <b>Ties and skips.</b> “About the same” pulls it toward the gaps right next to that place; “can't compare”
            just tries someone else.
          </li>
          <li>
            <b>Accuracy first.</b> There's no fixed number of questions. jelly keeps asking while another answer is
            expected to make the placement noticeably more accurate, and stops once the expected error is tiny. Being
            off by less than 0.1 points doesn't count, since nobody can reliably tell places that close apart. That's
            about 3 questions for 5 places, 5–6 for 15 and 8–10 for a few hundred, never more than 12. In simulations
            with realistically inconsistent people, a clearly wrong placement (past a place 0.5+ points away) is 4× to
            over 100× rarer than with a plain binary search capped at five questions.
          </li>
          <li>
            <b>Every answer is remembered.</b> Placing a new spot between two older ones says something about those
            two as well, so the evidence keeps piling up as your list grows. When your answers, taken together, say a
            lower spot is better than a higher one, jelly offers a quick check: it asks you about that pair directly
            and fixes the order if you agree. Nothing moves without you, and your latest word on a pair (an answer or
            a drag) always wins. Re-ranking a spot starts its history fresh.
          </li>
        </ul>
        <Nerd>
          <p>
            <b>Starting belief.</b> Each gap <Tex>k</Tex> has a reference score <Tex>m_k</Tex> (the average of its two
            neighbours; past either end, 0.35 beyond the end score). With gut rating <Tex>g</Tex>:
          </p>
          <Tex block>{String.raw`w_k \;\propto\; \exp\!\left(-\frac{(g - m_k)^2}{2\sigma^2}\right) + 0.03`}</Tex>
          <p>
            with <Tex>\sigma = 1.5</Tex>. The small floor of 0.03 means no gap is ever ruled out by your gut alone.
          </p>
          <p>
            <b>After each answer.</b> Picture the list on a line, each place at its score (plus 0.01 per rank, so
            equal scores keep their order), and gap <Tex>k</Tex> at <Tex>x_k</Tex>. If the new place truly belongs in
            gap <Tex>k</Tex>, an answer about place <Tex>i</Tex> at <Tex>x_i</Tex> agrees with that with probability
          </p>
          <Tex block>{String.raw`P(\text{agrees}) = \lambda + (1 - 2\lambda)\,\Phi\!\left(\frac{|x_k - x_i|}{\nu}\right)`}</Tex>
          <p>
            where <Tex>\Phi</Tex> is the normal CDF, <Tex>\nu = 0.3</Tex> points is how blurry a preference is (0.225
            for like vs. like) and <Tex>\lambda = 0.03</Tex> covers slips. Every gap's weight is multiplied by the chance
            of the answer you actually gave.
          </p>
          <p>
            <b>Which question, and when to stop.</b> The best guess <Tex>{String.raw`\hat k`}</Tex> is the weighted
            median gap, and the expected error (in points) is
          </p>
          <Tex block>{String.raw`\mathrm{err} = \sum_k w_k \max\bigl(0,\ |x_k - x_{\hat k}| - 0.1\bigr)`}</Tex>
          <p>
            jelly asks about the place that lowers it the most on average over both answers (a same-cuisine
            place gets a 25% edge), and stops once it's below 0.02, once no question would lower it by
            0.005, or after 12 questions.
          </p>
          <p>
            <b>Order checks.</b> jelly fits a Bradley-Terry model to every stored answer (the latest per pair, with
            the same <Tex>\lambda</Tex> and <Tex>\nu</Tex> as above), anchoring each spot near its current position
            with a Gaussian prior of spread 0.5 points. If the fit puts a lower spot more than 0.25 points above a
            higher one, that pair gets flagged, unless you answered that exact pair in favour of the current order.
            The prompt only appears once some conflict passes 0.35. When you confirm a conflict, jelly makes whichever
            of two moves (the lower spot up, or the higher spot down) agrees better with everything else you've said.
            In simulations of 80-spot lists built by inconsistent people, the flagged pairs are really out of order
            over 90% of the time, and a handful of checks removes over half of the clearly wrong pairs.
          </p>
        </Nerd>
      </Section>

      <Section id="score" eyebrow="Step 3" title="From order to score">
        <p>
          Once everything is in order, jelly turns positions into the 1–10 scores you see. The order is fixed; only the
          numbers are being decided. jelly treats your order as the truth and each gut rating as a rough reading of it:
          when people rate the same thing twice, each rating is typically about a point off, so a gut rating is a hint,
          not a verdict.
        </p>
        <ol className="list-decimal space-y-1.5 pl-5 marker:font-bold marker:text-jade-600">
          <li>
            <b>Your gut, your scale.</b> Where your order and your gut agree, a place's score stays close to its gut
            rating. The level comes from you: a list of 150 places that all felt amazing stays high however long it
            gets. That's how Alex and Sam end up in different places above.
          </li>
          <li>
            <b>Your order beats your gut.</b> If a place you rated 7.0 beat one you rated 8.0, your choice says the first
            is better, and that's what the scores show: about 7.7 and 7.3. Scores only go down the list, and places
            you rated the same get spread out by your order instead of sharing one number.
          </li>
          <li>
            <b>Clear overrules win.</b> Drag a place you rated 6.0 above a run of 9s and your order has clearly
            overruled your gut. jelly then mostly ignores that 6.0 instead of dragging every 9 down to meet it: the
            moved place joins the 9s and the rest barely move.
          </li>
          <li>
            <b>It learns how much to trust you.</b> If your gut ratings keep agreeing with your order, jelly takes them
            more literally; if they're all over the place, it leans more on the order.
          </li>
        </ol>
        <ScoreDemo />
        <Nerd>
          <p>
            Each place <Tex>k</Tex> in list order has a true score <Tex>s_k</Tex>, with{' '}
            <Tex>{String.raw`s_1 \ge s_2 \ge \cdots \ge s_n`}</Tex>. Its gut rating is that score plus noise, drawn
            from a heavy-tailed Student-<Tex>t</Tex> (4 degrees of freedom) so the occasional way-off gut doesn't
            drag its neighbours. Before seeing any gut ratings, true scores are spread around your list's median gut
            rating <Tex>m</Tex>:
          </p>
          <Tex block>{String.raw`g_k = s_k + \sigma\,\varepsilon_k,\quad \varepsilon_k \sim t_4, \qquad s_k \sim \mathcal N(m, \tau^2)`}</Tex>
          <p>
            Your score is the expected true score given all your gut ratings and the order,{' '}
            <Tex>{String.raw`\hat s_k = \mathbb E[s_k \mid g_1, \dots, g_n,\ s_1 \ge \cdots \ge s_n]`}</Tex>. Since the
            order only links neighbours, it's computed exactly on a 0.1-point grid with one pass down the list and one
            back up, like a hidden Markov model.
          </p>
          <p>
            <b>How noisy is a gut feeling?</b> In re-rating studies, people rate the same movies again a day or
            weeks later and often give a different answer: on a 1–10 scale, each rating is typically about 0.9–1
            points off (Amatriain et al. 2009), and answers drift further over weeks and months (Hill et al. 1995;
            Cosley et al. 2003). So jelly starts from noise of about ±1 point (<Tex>{String.raw`\sigma = 0.75`}</Tex> for the <Tex>t</Tex>), and doesn't fix <Tex>\sigma</Tex> or the spread{' '}
            <Tex>\tau</Tex>: it averages over a range of both, weighting each by how well it explains your gut ratings
            given your order, <Tex>{String.raw`P(g \mid \text{order}, \sigma, \tau)`}</Tex>. A list whose guts keep
            agreeing with its order points to small noise and a tight spread, so a long list of amazing places isn't
            stretched down the scale. Scores are rounded to 0.1 and kept within 1–10.
          </p>
          <p>
            <b>Why not just fit the guts?</b> Earlier versions found the closest scores to your gut ratings that never
            rise down the list (isotonic regression). That trusts every gut rating to the decimal: a 7.0 you ranked
            above an 8.0 met it at 7.5, and the two stayed pinned there for good. In simulations of people whose
            gut ratings are off by up to a point and a half, the new scores land 10–28% closer to how they really feel
            on lists of 20 or more (more the noisier the guts), and about the same on very short lists.
          </p>
          <p>
            <b>Why not Elo?</b> Earlier versions spread the Elo ratings from Step 2 over your scale. But you answer
            “this or that?” almost deterministically and each place only meets a few others, so the size of an Elo gap
            says next to nothing. Worse, giving every rank a minimum Elo gap stretched long lists: 150 places you rated
            9.5 down to 8.0 came out as 10.0 down to 5.0. So jelly dropped Elo entirely: the order comes from your
            answers, and the scores from fitting your gut ratings to that order.
          </p>
        </Nerd>
      </Section>

      <Section id="friends" eyebrow="Friends" title="Taste match and predictions">
        <p>
          Follow friends and jelly can tell you how much your taste overlaps, and guess how much you'd like a place
          they've been to. Both depend on comparing people on their <b>own</b> scale: a tough grader's 7.6 can mean
          the same thing as your 9.4.
        </p>
        <p>Taste match blends three views of the places you've both ranked:</p>
        <ul className="list-disc space-y-1.5 pl-5 marker:text-jade-500">
          <li>
            <b>Pearson correlation</b>: when your scores go up, do theirs? It ignores scale entirely.
          </li>
          <li>
            <b>Kendall's tau</b>: take every pair of places. Do you both put them in the same order?
          </li>
          <li>
            <b>z-agreement</b>: how close you are once each score is expressed as “how far above my usual”. It still
            works with just one or two places in common.
          </li>
        </ul>
        <p>
          Then a dose of humility: with few places in common, the result gets pulled toward a neutral starting point.
          One shared favourite shouldn't make anyone your taste twin.
        </p>
        <TasteDemo />
        <p>
          The guess works the same way: jelly asks how far above <i>their</i> usual each friend rated the place, averages
          that (trusting closer palates more), and translates it back onto <i>your</i> scale. When there's little to
          go on, it leans on how you've rated similar cuisines. Eat Together uses these guesses to sort “friends' top
          picks you haven't tried”, next to the places you all want to try and the favourites you share.
        </p>
        <Nerd>
          <p>With <Tex>n</Tex> places in common:</p>
          <Tex block>{String.raw`\text{sim}_{\text{raw}} = 0.5\,r + 0.35\,\tau + 0.15\,z`}</Tex>
          <Tex block>{String.raw`\text{sim} = \frac{n}{n+3}\,\text{sim}_{\text{raw}} + \frac{3}{n+3}\cdot 0.15`}</Tex>
          <p>
            The displayed match is <Tex>{String.raw`68 + 30\,(0.65\,\text{sim}_{\text{raw}} + 0.35\,z)`}</Tex>, kept
            between 35% and 99%. For a place you haven't been, each rater <Tex>u</Tex> with similarity{' '}
            <Tex>{String.raw`\text{sim}_u > 0`}</Tex> contributes their standardised score, and the result is mapped
            onto your mean and spread (Resnick's collaborative filtering):
          </p>
          <Tex block>{String.raw`z_u = \frac{s_u - \mu_u}{\sigma_u}`}</Tex>
          <Tex block>{String.raw`\hat s_{\text{you}} = \mu_{\text{you}} + \sigma_{\text{you}}\,\frac{\sum_u w_u z_u}{\sum_u w_u}`}</Tex>
          <Tex block>{String.raw`w_u = \text{sim}_u \times \begin{cases} 1.35 & \text{friend you follow} \\ 1 & \text{otherwise} \end{cases}`}</Tex>
          <p>
            That's blended with your personal prior (your average, nudged by how you rate the same cuisine) with weight{' '}
            <Tex>{String.raw`\alpha = \tfrac{W}{W + 0.35}`}</Tex>, where <Tex>{String.raw`W = \sum_u w_u`}</Tex>: the more
            evidence from other people, the less the prior matters. Cuisine nudges are damped the same way,{' '}
            <Tex>{String.raw`\tfrac{n_c}{n_c + 2}`}</Tex>, so one great sushi dinner doesn't decide every sushi place.
          </p>
        </Nerd>
      </Section>

      <Section id="ai" eyebrow="Voice & AI" title="Talk to your lists in Gemini or Claude">
        <p>
          Connect jelly to{' '}
          <a
            href={CLAUDE_DIRECTORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-jade-700 underline decoration-jade-300 underline-offset-2 hover:decoration-jade-600 dark:text-jade-300 dark:decoration-jade-700"
          >
            Claude
          </a>{' '}
          (listed in the Claude Directory as <b>eatwithjelly</b>), Gemini, or ChatGPT to talk to your lists. Walk out
          of a restaurant, tell your assistant what you thought by voice, answer a couple of side-by-side picks, and it
          will rank the spot using jelly’s calibrated verbal scale—never naive “9/10” numbers—save your favourite
          dishes, and offer to post a review.
        </p>
        <AboutAiSetupCard />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Choose Read &amp; Write (recommended) or Read-only when signing in, and disconnect anytime in{' '}
          <b>Profile › Use with Gemini &amp; Claude</b>.
        </p>
        <Nerd>
          <p>
            jelly hosts a stateless remote <b>Model Context Protocol (MCP)</b> server at{' '}
            <code className="font-mono text-xs">{MCP_SERVER_URL}</code> protected by <b>OAuth 2.1</b> (PKCE S256,
            Dynamic Client Registration, and Client ID Metadata Documents). It’s listed in the Claude Connectors
            Directory as <b>eatwithjelly</b>, and also works with Gemini, ChatGPT, Cursor, and any other
            MCP-compatible client. During ranking, the server never exposes raw numeric label-to-score boundaries—only
            jelly’s 20 verbal vibe bands—so assistants calibrate against real sentiment rather than human 1–10 numbers.
          </p>
        </Nerd>
      </Section>

      <Section id="name" eyebrow="The name" title="Why “jelly”?">
        <p>
          Two reasons. Ofek's favourite candy is Jelly Belly, and he loved visiting the factory to pick up Belly Flops,
          the oddly shaped beans that didn't make the cut. Hence the beans in the logo.
        </p>
        <p>
          And Jelly was the family cat. She passed away recently, and this app carries her name in her memory.
        </p>
      </Section>

      <Section id="us" eyebrow="Who we are" title="The people behind it">
        <p>
          jelly is built by <A href="https://ofek.phd">Ofek Gila</A>, with plenty of input from{' '}
          <b>Nicole</b>, his wife and a big foodie, and <b>Koren</b>, his brother, whose critique of rigid buckets
          shaped jelly's premise. It's a small, personal project for
          people who like keeping track of where they've been and what was worth it.
        </p>
      </Section>

      <Section id="free" eyebrow="Free, no ads" title="Here’s why it’s free">
        <div className="grid grid-cols-3 gap-2">
          {FREE_STATS.map((s) => (
            <div
              key={s.label}
              className="rounded-2xl border border-zinc-200 bg-white px-2 py-4 text-center dark:border-zinc-800 dark:bg-zinc-900/70"
            >
              <div className="font-display text-2xl font-extrabold tabular-nums text-jade-700 sm:text-3xl dark:text-jade-300">
                {s.value}
              </div>
              <div className="mt-1 text-[12px] leading-tight text-zinc-500 dark:text-zinc-400">{s.label}</div>
            </div>
          ))}
        </div>
        <div className="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
          <p>
            jelly is a pet project I built for family & friends. It costs me under $50 a year to run, so it's free –
            no ads, no subscriptions, and your data is never sold.
          </p>
          <p className="mt-3">
            I don't plan to ever charge for jelly. If usage and costs grew a lot, I might need some other way to cover
            them. I don't expect that to happen, but if it ever does, you'll hear about it clearly, well in advance –
            nothing will quietly change under you.
          </p>
          <p className="mt-3 text-right font-semibold text-zinc-800 dark:text-zinc-100">– Ofek</p>
        </div>
      </Section>

      <Section id="feedback" eyebrow="Feedback" title="Ask for it, and it might ship tomorrow">
        <p>
          Missing a list, found a bug, or wish something worked differently? Send it from{' '}
          <b>Settings › Send feedback</b> in the app. Ofek reads every message, and most requests ship within 24 hours.
        </p>
        <p>
          <a
            href="/?feedback=1"
            className="inline-flex items-center gap-2 rounded-full border border-jade-300 bg-white px-4 py-2 text-sm font-semibold text-jade-700 hover:border-jade-500 dark:border-jade-800 dark:bg-zinc-900 dark:text-jade-300 dark:hover:border-jade-600"
          >
            <MessageCircleHeart className="h-4 w-4" /> Send feedback
          </a>
        </p>
      </Section>

      <footer className="mt-16 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-6 text-sm dark:border-zinc-800">
        <a
          href="/"
          className="inline-flex items-center gap-2 rounded-full bg-jade-600 px-4 py-2 font-semibold text-white hover:bg-jade-700 dark:bg-jade-500 dark:text-jade-950"
        >
          <JellyBeanIcon size={18} /> Open jelly
        </a>
        <a href="/privacy.html" className="text-zinc-400 underline hover:text-zinc-600 dark:hover:text-zinc-300">
          Privacy
        </a>
        <p className="w-full text-xs text-zinc-400 dark:text-zinc-500">
          Movie & TV data and posters from <A href="https://www.themoviedb.org">TMDB</A>. jelly uses the TMDB API
          but is not endorsed or certified by TMDB. Book data and covers from{' '}
          <A href="https://books.google.com">Google Books</A>. Video game data from{' '}
          <A href="https://www.igdb.com">IGDB</A>. Board game data:
        </p>
        <p className="w-full">
          <PoweredByBgg />
        </p>
      </footer>
    </main>
  </div>
);
