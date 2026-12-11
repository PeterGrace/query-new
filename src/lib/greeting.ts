/**
 * Builds a personalized, time- and day-aware welcome message for the landing page.
 * Pure functions so the greeting can be computed client-side from the user's
 * local clock (avoids server/client time skew) and unit-reasoned about easily.
 */

/**
 * Derives a friendly first name from an email address.
 * `ada@example.com` -> "Ada", `ada.lovelace@example.com` -> "Ada".
 * Returns null when nothing usable can be extracted.
 */
export function firstNameFromEmail(email?: string | null): string | null {
  // Take the local part, then its first chunk before any `.`, `_`, `-` or `+`.
  const first = email?.split('@')[0]?.split(/[._\-+]/)[0]?.trim();
  if (!first) return null;
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

type TimeOfDay = 'lateNight' | 'morning' | 'afternoon' | 'evening';

function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'lateNight';
}

const TIME_GREETING: Record<TimeOfDay, string> = {
  morning: 'Good morning',
  afternoon: 'Good afternoon',
  evening: 'Good evening',
  lateNight: 'Working late',
};

/**
 * Picks an element from `options` using a caller-supplied seed. The component
 * generates the seed once per page load, so the message stays stable while
 * mounted (no flicker on the time refresh) but varies from visit to visit.
 */
function pick<T>(options: T[], seed: number): T {
  return options[seed % options.length];
}

/**
 * General, day-agnostic prompts shown on ordinary days. Kept warm and
 * action-oriented — a nudge toward asking a question, not a tagline.
 */
const GENERAL_GREETINGS = [
  'Where should we dig in?',
  'What would you like to explore today?',
  'What’s on your mind today?',
  'Got a question? Let’s answer it with data.',
  'What story is your data telling today?',
  'Let’s turn a question into an answer.',
  'Curious about something? Let’s look into it.',
  'Point me at a question and we’ll dig in.',
  'What do you want to understand today?',
  'Let’s find something interesting in your data.',
  'Pick a thread and we’ll pull on it.',
  'Ask a question or build a dashboard.',
  'Ready when you are.',
];

function subtitleFor(now: Date, seed: number): string {
  const day = now.getDay(); // 0 = Sunday ... 6 = Saturday
  const tod = timeOfDay(now.getHours());

  if (tod === 'lateNight') {
    return pick(
      [
        'Burning the midnight oil — I’m here whenever you’re ready.',
        'Quiet hours are great for digging into the data.',
        'Up late? Let’s make it productive.',
      ],
      seed,
    );
  }

  // Weekend
  if (day === 0 || day === 6) {
    return pick(
      [
        'Hope your weekend’s going well.',
        `Happy ${day === 0 ? 'Sunday' : 'Saturday'} — let’s find something interesting.`,
        'Working on the weekend? Let’s make it count.',
      ],
      seed,
    );
  }

  // Monday
  if (day === 1) {
    return pick(
      [
        'A fresh week to dig into the numbers.',
        'Hope you had a good weekend — let’s get rolling.',
        'New week, new questions. What’s first?',
      ],
      seed,
    );
  }

  // Friday
  if (day === 5) {
    return pick(
      [
        'Almost the weekend — let’s finish strong.',
        'Happy Friday. What would you like to explore?',
        'Let’s wrap the week with something insightful.',
      ],
      seed,
    );
  }

  // Midweek (Tue–Thu) — general, day-agnostic prompts.
  return pick(GENERAL_GREETINGS, seed);
}

export interface Greeting {
  title: string;
  subtitle: string;
}

/**
 * Builds the full greeting from the current local time and (optional) name.
 */
export function buildGreeting({
  email,
  now,
  seed,
}: {
  email?: string | null;
  now: Date;
  /** Random integer chosen once per page load to select message variants. */
  seed: number;
}): Greeting {
  const name = firstNameFromEmail(email);
  const base = TIME_GREETING[timeOfDay(now.getHours())];
  const title = name ? `${base}, ${name}` : base;
  return { title, subtitle: subtitleFor(now, seed) };
}
