export interface ReactionChoice {
  readonly key: string;
  readonly emoji: string;
  readonly label: string;
  readonly keywords: string;
}

export interface EmojiCategory {
  readonly id: string;
  readonly label: string;
  readonly items: ReadonlyArray<ReactionChoice>;
}

/** Standard Microsoft Teams quick reaction keys. */
export const QUICK_REACTIONS: ReadonlyArray<ReactionChoice> = [
  { key: "like", emoji: "👍", label: "Like", keywords: "thumbs up yes ok approve" },
  { key: "heart", emoji: "❤️", label: "Heart", keywords: "love thanks appreciate" },
  { key: "laugh", emoji: "😂", label: "Laugh", keywords: "funny lol haha joy" },
  { key: "surprised", emoji: "😮", label: "Surprised", keywords: "wow whoa shocked" },
  { key: "sad", emoji: "😢", label: "Sad", keywords: "cry sorry tear" },
  { key: "angry", emoji: "😠", label: "Angry", keywords: "mad frustrated" },
];

/** Categorized emoji catalog using Teams reaction keys with glyphs kept for display. */
export const EMOJI_CATEGORIES: ReadonlyArray<EmojiCategory> = [
  {
    id: "quick",
    label: "Quick",
    items: QUICK_REACTIONS,
  },
  {
    id: "celebration",
    label: "Work & Ship",
    items: [
      { key: "1f525_fire", emoji: "🔥", label: "Fire", keywords: "fire hot lit awesome" },
      { key: "1f680_rocket", emoji: "🚀", label: "Rocket", keywords: "ship launch deploy fast" },
      {
        key: "1f389_partypopper",
        emoji: "🎉",
        label: "Party",
        keywords: "tada celebrate congrats",
      },
      {
        key: "2705_whiteheavycheckmark",
        emoji: "✅",
        label: "Check",
        keywords: "done verified pass green",
      },
      { key: "1f440_eyes", emoji: "👀", label: "Eyes", keywords: "looking review watching" },
      { key: "1f4af_100", emoji: "💯", label: "100", keywords: "hundred perfect agree" },
      {
        key: "1f64c_raisinghands",
        emoji: "🙌",
        label: "Hands",
        keywords: "hooray praise celebrate",
      },
      { key: "1f44f_clap", emoji: "👏", label: "Clap", keywords: "applause bravo nice" },
      { key: "1f64f_pray", emoji: "🙏", label: "Thanks", keywords: "please grateful pray" },
      { key: "1f4aa_muscle", emoji: "💪", label: "Strong", keywords: "muscle power nice" },
      { key: "1f3af_bullseye", emoji: "🎯", label: "Target", keywords: "bullseye exact spot on" },
      { key: "26a1_zap", emoji: "⚡", label: "Zap", keywords: "fast lightning speed" },
      { key: "1f4a1_bulb", emoji: "💡", label: "Idea", keywords: "bulb insight smart" },
      { key: "2b50_star", emoji: "⭐", label: "Star", keywords: "favorite great" },
      { key: "1f3c6_trophy", emoji: "🏆", label: "Trophy", keywords: "win champion award" },
      { key: "2728_sparkles", emoji: "✨", label: "Sparkles", keywords: "polish magic clean" },
    ],
  },
  {
    id: "faces",
    label: "Faces",
    items: [
      { key: "1f60a_blush", emoji: "😊", label: "Smile", keywords: "happy warm nice" },
      { key: "1f604_smile", emoji: "😄", label: "Grin", keywords: "happy smile" },
      { key: "1f914_thinking", emoji: "🤔", label: "Thinking", keywords: "hmm consider wonder" },
      { key: "1f605_sweatsmile", emoji: "😅", label: "Sweat smile", keywords: "phew relief oops" },
      { key: "1f60e_sunglasses", emoji: "😎", label: "Cool", keywords: "sunglasses slick" },
      { key: "1f92f_explodinghead", emoji: "🤯", label: "Mind blown", keywords: "woah amazed" },
      { key: "1fae1_salutingface", emoji: "🫡", label: "Salute", keywords: "roger on it sir" },
      {
        key: "1f973_partyingface",
        emoji: "🥳",
        label: "Party face",
        keywords: "celebrate birthday",
      },
      { key: "1f62c_grimacing", emoji: "😬", label: "Grimace", keywords: "awkward yikes" },
      { key: "1fae0_meltingface", emoji: "🫠", label: "Melting", keywords: "tired overwhelmed" },
      { key: "1f926_facepalm", emoji: "🤦", label: "Facepalm", keywords: "doh oops" },
      { key: "1f937_shrug", emoji: "🤷", label: "Shrug", keywords: "idk dunno" },
    ],
  },
  {
    id: "gestures",
    label: "Gestures & Status",
    items: [
      {
        key: "1f44e_thumbsdown",
        emoji: "👎",
        label: "Thumbs down",
        keywords: "no reject disagree",
      },
      { key: "1f44c_okhand", emoji: "👌", label: "OK", keywords: "good fine agree" },
      { key: "1f91d_handshake", emoji: "🤝", label: "Handshake", keywords: "deal agreed sync" },
      { key: "1f44b_wave", emoji: "👋", label: "Wave", keywords: "hello hi bye" },
      { key: "261d_pointup", emoji: "☝️", label: "Point up", keywords: "this above agree" },
      { key: "2795_heavyplussign", emoji: "➕", label: "Plus one", keywords: "add agree plus" },
      { key: "26a0_warning", emoji: "⚠️", label: "Warning", keywords: "caution alert care" },
      { key: "1f6d1_stopsign", emoji: "🛑", label: "Stop", keywords: "block halt wait" },
      { key: "2753_question", emoji: "❓", label: "Question", keywords: "what ask" },
      { key: "1f4cc_pushpin", emoji: "📌", label: "Pin", keywords: "save important" },
      { key: "23f3_hourglass", emoji: "⏳", label: "Hourglass", keywords: "waiting loading time" },
      { key: "1f512_lock", emoji: "🔒", label: "Lock", keywords: "security private safe" },
    ],
  },
  {
    id: "dev",
    label: "Engineering",
    items: [
      { key: "1f41b_bug", emoji: "🐛", label: "Bug", keywords: "issue defect fix" },
      { key: "1f6e0_hammerandwrench", emoji: "🛠️", label: "Tools", keywords: "fix build refactor" },
      { key: "1f4e6_package", emoji: "📦", label: "Package", keywords: "release build ship" },
      { key: "1f9ea_testtube", emoji: "🧪", label: "Test", keywords: "experiment verify qa" },
      {
        key: "1f4c8_chartincreasing",
        emoji: "📈",
        label: "Chart up",
        keywords: "metrics growth perf",
      },
      {
        key: "1f4c9_chartdecreasing",
        emoji: "📉",
        label: "Chart down",
        keywords: "latency drop decrease",
      },
      { key: "1f4dd_memo", emoji: "📝", label: "Memo", keywords: "docs note write" },
      { key: "2615_coffee", emoji: "☕", label: "Coffee", keywords: "break morning caffeine" },
    ],
  },
];

const KEY_TO_EMOJI = new Map<string, string>([
  ...EMOJI_CATEGORIES.flatMap((category) =>
    category.items.map((item): readonly [string, string] => [item.key.toLowerCase(), item.emoji]),
  ),
  ["fire", "🔥"],
  ["rocket", "🚀"],
  ["tada", "🎉"],
  ["eyes", "👀"],
  ["clap", "👏"],
]);

/** Maps a Teams reaction key or raw emoji string to a displayable emoji glyph. */
export function reactionKeyToEmoji(key: string): string {
  const direct = KEY_TO_EMOJI.get(key.toLowerCase());
  if (direct !== undefined) return direct;
  return key;
}

/** Filters the full emoji catalog by query text against labels and keywords. */
export function searchEmojiCatalog(query: string): ReadonlyArray<ReactionChoice> {
  const trimmed = query.trim().toLowerCase();
  const seen = new Set<string>();
  const matches: Array<ReactionChoice> = [];
  for (const category of EMOJI_CATEGORIES) {
    for (const item of category.items) {
      if (seen.has(item.key)) continue;
      if (
        trimmed.length === 0 ||
        item.label.toLowerCase().includes(trimmed) ||
        item.keywords.includes(trimmed) ||
        item.key.toLowerCase().includes(trimmed)
      ) {
        seen.add(item.key);
        matches.push(item);
      }
    }
  }
  return matches;
}
