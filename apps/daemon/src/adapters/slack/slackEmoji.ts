const EMOJI_BY_SHORTCODE: ReadonlyMap<string, string> = new Map(
  `+1 👍 thumbsup 👍 -1 👎 thumbsdown 👎 heart ❤️ joy 😂 rolling_on_the_floor_laughing 🤣
smile 😄 smiley 😃 grinning 😀 grin 😁 laughing 😆 satisfied 😆 sweat_smile 😅 slightly_smiling_face 🙂
upside_down_face 🙃 wink 😉 blush 😊 innocent 😇 heart_eyes 😍 star-struck 🤩 kissing_heart 😘
yum 😋 stuck_out_tongue 😛 stuck_out_tongue_winking_eye 😜 zany_face 🤪 hugging_face 🤗
face_with_hand_over_mouth 🤭 shushing_face 🤫 thinking_face 🤔 zipper_mouth_face 🤐
face_with_raised_eyebrow 🤨 neutral_face 😐 expressionless 😑 no_mouth 😶 smirk 😏 unamused 😒
face_with_rolling_eyes 🙄 grimacing 😬 relieved 😌 pensive 😔 sleepy 😪 sleeping 😴 mask 😷
exploding_head 🤯 face_with_cowboy_hat 🤠 partying_face 🥳 sunglasses 😎 nerd_face 🤓
confused 😕 worried 😟 slightly_frowning_face 🙁 open_mouth 😮 hushed 😯 astonished 😲 flushed 😳
pleading_face 🥺 frowning 😦 anguished 😧 fearful 😨 cold_sweat 😰 disappointed_relieved 😥 cry 😢
sob 😭 scream 😱 confounded 😖 persevere 😣 disappointed 😞 sweat 😓 weary 😩 tired_face 😫
yawning_face 🥱 triumph 😤 rage 😡 angry 😠 skull 💀 poop 💩 hankey 💩 clown_face 🤡 ghost 👻
alien 👽 robot_face 🤖 see_no_evil 🙈 hear_no_evil 🙉 speak_no_evil 🙊 melting_face 🫠
saluting_face 🫡 smiling_face_with_tear 🥲 wave 👋 raised_hand ✋ hand ✋ ok_hand 👌 v ✌️
crossed_fingers 🤞 call_me_hand 🤙 point_left 👈 point_right 👉 point_up ☝️ point_up_2 👆
point_down 👇 fist ✊ facepunch 👊 punch 👊 clap 👏 raised_hands 🙌 open_hands 👐 handshake 🤝
pray 🙏 writing_hand ✍️ muscle 💪 eyes 👀 eye 👁️ brain 🧠 heart_hands 🫶 shrug 🤷 face_palm 🤦
facepalm 🤦 man-shrugging 🤷‍♂️ woman-shrugging 🤷‍♀️ man-facepalming 🤦‍♂️ woman-facepalming 🤦‍♀️
broken_heart 💔 orange_heart 🧡 yellow_heart 💛 green_heart 💚 blue_heart 💙 purple_heart 💜
black_heart 🖤 white_heart 🤍 sparkling_heart 💖 two_hearts 💕 100 💯 boom 💥 collision 💥
dizzy 💫 zzz 💤 fire 🔥 sparkles ✨ star ⭐ star2 🌟 zap ⚡ rainbow 🌈 sunny ☀️ cloud ☁️
snowflake ❄️ ocean 🌊 tada 🎉 confetti_ball 🎊 balloon 🎈 birthday 🎂 gift 🎁 trophy 🏆 medal 🏅
first_place_medal 🥇 dart 🎯 rocket 🚀 airplane ✈️ car 🚗 ship 🚢 house 🏠 office 🏢
coffee ☕ tea 🍵 beer 🍺 beers 🍻 wine_glass 🍷 champagne 🍾 clinking_glasses 🥂 pizza 🍕
hamburger 🍔 cake 🍰 cookie 🍪 taco 🌮 popcorn 🍿 dog 🐶 cat 🐱 unicorn_face 🦄 bug 🐛 bee 🐝
turtle 🐢 snail 🐌 penguin 🐧 seedling 🌱 christmas_tree 🎄 white_check_mark ✅
heavy_check_mark ✔️ ballot_box_with_check ☑️ x ❌ heavy_multiplication_x ✖️ warning ⚠️
no_entry ⛔ no_entry_sign 🚫 question ❓ grey_question ❔ exclamation ❗ heavy_exclamation_mark ❗
bangbang ‼️ heavy_plus_sign ➕ heavy_minus_sign ➖ arrow_right ➡️ arrow_left ⬅️ arrow_up ⬆️
arrow_down ⬇️ red_circle 🔴 large_orange_circle 🟠 large_yellow_circle 🟡 large_green_circle 🟢
large_blue_circle 🔵 large_purple_circle 🟣 white_circle ⚪ black_circle ⚫ rotating_light 🚨
construction 🚧 hourglass ⌛ hourglass_flowing_sand ⏳ alarm_clock ⏰ stopwatch ⏱️ calendar 📅
date 📅 spiral_calendar_pad 🗓️ memo 📝 pencil 📝 pencil2 ✏️ book 📖 books 📚 bookmark 🔖
paperclip 📎 pushpin 📌 round_pushpin 📍 link 🔗 mag 🔍 mag_right 🔎 lock 🔒 unlock 🔓 key 🔑
hammer 🔨 wrench 🔧 hammer_and_wrench 🛠️ gear ⚙️ package 📦 inbox_tray 📥 outbox_tray 📤
email 📧 envelope ✉️ phone ☎️ telephone_receiver 📞 iphone 📱 computer 💻 desktop_computer 🖥️
bulb 💡 battery 🔋 bell 🔔 no_bell 🔕 mega 📣 loudspeaker 📢 speech_balloon 💬 thought_balloon 💭
chart_with_upwards_trend 📈 chart_with_downwards_trend 📉 bar_chart 📊 moneybag 💰 money_with_wings 💸
dollar 💵 credit_card 💳 test_tube 🧪 microscope 🔬 shield 🛡️ checkered_flag 🏁 bow 🙇 ok 🆗
cool 🆒 new 🆕 sos 🆘 recycle ♻️ repeat 🔁 arrows_counterclockwise 🔄 musical_note 🎵 headphones 🎧
art 🎨 clapper 🎬 camera 📷 video_camera 📹 tv 📺 crystal_ball 🔮 magic_wand 🪄 broom 🧹 ice_cube 🧊
technologist 🧑‍💻 male-technologist 👨‍💻 female-technologist 👩‍💻 dancer 💃 man_dancing 🕺 runner 🏃`
    .split(/\s+/)
    .reduce<Array<[string, string]>>((pairs, token, index, tokens) => {
      if (index % 2 === 0) pairs.push([token, tokens[index + 1] ?? token]);
      return pairs;
    }, []),
);

const LIGHTEST_SKIN_TONE = 0x1f3fb;

/** Slack numbers skin tones from 2, the lightest, to 6. */
function applySkinTone(emoji: string, tone: number): string {
  const [hand = "", ...rest] = emoji;
  if (hand === ":") return emoji;
  const modifier = String.fromCodePoint(LIGHTEST_SKIN_TONE + tone - 2);
  return `${hand}${modifier}${rest.join("").replace(/^\uFE0F/, "")}`;
}

/** Shows a Slack shortcode as its emoji, or as `:name:` for custom and unknown ones. */
export function slackShortcodeToEmoji(shortcode: string): string {
  const [base = shortcode, tone] = shortcode.split("::skin-tone-");
  const emoji = EMOJI_BY_SHORTCODE.get(base) ?? `:${base}:`;
  return tone === undefined ? emoji : applySkinTone(emoji, Number(tone));
}

/** Finds the Slack shortcode of an emoji. */
export function slackEmojiToShortcode(emoji: string): string | undefined {
  return [...EMOJI_BY_SHORTCODE].find(([, known]) => known === emoji)?.[0];
}
