import type { OwnEmoji } from "../../store/ownEmoji.ts";
import type { PersonPicture } from "../../store/personPictures.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { withSkinTone } from "../skinTone.ts";
import {
  asRecord,
  asString,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { requestSlackPicture } from "./slackPicture.ts";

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
snowflake ❄️ ocean 🌊 tada 🎉 confetti_ball 🎊 balloon 🎈 birthday 🎂 gift 🎁 trophy 🏆 medal 🎖️
first_place_medal 🥇 dart 🎯 rocket 🚀 airplane ✈️ car 🚗 ship 🚢 house 🏠 office 🏢
coffee ☕ tea 🍵 beer 🍺 beers 🍻 wine_glass 🍷 champagne 🍾 clinking_glasses 🥂 pizza 🍕
hamburger 🍔 cake 🍰 cookie 🍪 taco 🌮 popcorn 🍿 dog 🐶 cat 🐱 unicorn_face 🦄 bug 🐛 bee 🐝
turtle 🐢 snail 🐌 penguin 🐧 seedling 🌱 christmas_tree 🎄 white_check_mark ✅
heavy_check_mark ✔️ ballot_box_with_check ☑️ x ❌ heavy_multiplication_x ✖️ warning ⚠️
no_entry ⛔ no_entry_sign 🚫 question ❓ grey_question ❔ exclamation ❗ heavy_exclamation_mark ❗
bangbang ‼️ heavy_plus_sign ➕ heavy_minus_sign ➖ arrow_right ➡️ arrow_left ⬅️ arrow_up ⬆️
arrow_down ⬇️ red_circle 🔴 large_orange_circle 🟠 large_yellow_circle 🟡 large_green_circle 🟢
large_blue_circle 🔵 large_purple_circle 🟣 white_circle ⚪ black_circle ⚫ rotating_light 🚨
construction 🚧 hourglass ⌛ hourglass_flowing_sand ⏳ alarm_clock ⏰ stopwatch ⏱️ calendar 📆
date 📅 spiral_calendar_pad 🗓️ memo 📝 pencil 📝 pencil2 ✏️ book 📖 books 📚 bookmark 🔖
paperclip 📎 pushpin 📌 round_pushpin 📍 link 🔗 mag 🔍 mag_right 🔎 lock 🔒 unlock 🔓 key 🔑
hammer 🔨 wrench 🔧 hammer_and_wrench 🛠️ gear ⚙️ package 📦 inbox_tray 📥 outbox_tray 📤
email ✉️ e-mail 📧 envelope ✉️ phone ☎️ telephone_receiver 📞 iphone 📱 computer 💻
desktop_computer 🖥️ bulb 💡 battery 🔋 bell 🔔 no_bell 🔕 mega 📣 loudspeaker 📢 speech_balloon 💬 thought_balloon 💭
chart_with_upwards_trend 📈 chart_with_downwards_trend 📉 bar_chart 📊 moneybag 💰 money_with_wings 💸
dollar 💵 credit_card 💳 test_tube 🧪 microscope 🔬 shield 🛡️ checkered_flag 🏁 bow 🙇 ok 🆗
cool 🆒 new 🆕 sos 🆘 recycle ♻️ repeat 🔁 arrows_counterclockwise 🔄 musical_note 🎵 headphones 🎧
art 🎨 clapper 🎬 camera 📷 video_camera 📹 tv 📺 crystal_ball 🔮 magic_wand 🪄 broom 🧹 ice_cube 🧊
technologist 🧑‍💻 male-technologist 👨‍💻 female-technologist 👩‍💻 dancer 💃 man_dancing 🕺 runner 🏃
raising_hand 🙋 woman-raising-hand 🙋‍♀️ man-raising-hand 🙋‍♂️ smiling_face_with_3_hearts 🥰
face_holding_back_tears 🥹 drooling_face 🤤 hot_face 🥵 cold_face 🥶 face_with_monocle 🧐
nauseated_face 🤢 face_vomiting 🤮 sneezing_face 🤧 face_with_thermometer 🤒 smiling_imp 😈
i_love_you_hand_sign 🤟 the_horns 🤘 spock-hand 🖖 pinched_fingers 🤌 palms_up_together 🤲
raised_back_of_hand 🤚 raised_hand_with_fingers_splayed 🖐️ nail_care 💅 selfie 🤳 kiss 💋
cupid 💘 gift_heart 💝 heartpulse 💗 heartbeat 💓 revolving_hearts 💞 brown_heart 🤎
heart_on_fire ❤️‍🔥 crown 👑 gem 💎 ring 💍 santa 🎅 jack_o_lantern 🎃 fireworks 🎆 sparkler 🎇
second_place_medal 🥈 third_place_medal 🥉 sports_medal 🏅 soccer ⚽ basketball 🏀
rugby_football 🏉 cricket_bat_and_ball 🏏 sun_with_face 🌞 sunrise 🌅 crescent_moon 🌙 umbrella ☂️
rose 🌹 tulip 🌷 cherry_blossom 🌸 hibiscus 🌺 sunflower 🌻 bouquet 💐 four_leaf_clover 🍀
palm_tree 🌴 herb 🌿 evergreen_tree 🌲 doughnut 🍩 burrito 🌯 sushi 🍣 ramen 🍜 fries 🍟
avocado 🥑 apple 🍎 banana 🍌 strawberry 🍓 cocktail 🍸 tropical_drink 🍹 croissant 🥐
cup_with_straw 🥤 bomb 💣 toolbox 🧰 clipboard 📋 file_folder 📁 open_file_folder 📂
floppy_disk 💾 octagonal_sign 🛑 vertical_traffic_light 🚦 truck 🚚 bike 🚲 bus 🚌 train 🚋
earth_africa 🌍 earth_americas 🌎 earth_asia 🌏 globe_with_meridians 🌐 up 🆙 top 🔝 soon 🔜
information_source ℹ️ large_green_square 🟩 large_red_square 🟥 white_large_square ⬜ one 1️⃣
two 2️⃣ three 3️⃣ four 4️⃣ five 5️⃣ six 6️⃣ seven 7️⃣ eight 8️⃣ nine 9️⃣ zero 0️⃣ keycap_ten 🔟
infinity ♾️ speaking_head_in_silhouette 🗣️ walking 🚶 baby 👶 monkey_face 🐵 monkey 🐒 dog2 🐕
elephant 🐘 lion_face 🦁 sloth 🦥 duck 🦆 otter 🦦 goat 🐐 sheep 🐑 ladybug 🐞 butterfly 🦋
crossed_flags 🎌 waving_white_flag 🏳️ triangular_flag_on_post 🚩 racing_car 🏎️ clock1 🕐
flag-england 🏴󠁧󠁢󠁥󠁮󠁧󠁿 flag-scotland 🏴󠁧󠁢󠁳󠁣󠁴󠁿 flag-wales 🏴󠁧󠁢󠁷󠁬󠁳󠁿
left_speech_bubble 🗨️ mailbox 📫 lower_left_ballpoint_pen 🖊️ spiral_note_pad 🗒️
card_index_dividers 🗂️ relaxed ☺️ stuck_out_tongue_closed_eyes 😝 money_mouth_face 🤑
lying_face 🤥 woozy_face 🥴 face_with_symbols_on_mouth 🤬 face_exhaling 😮‍💨 dotted_line_face 🫥
cn 🇨🇳 de 🇩🇪 es 🇪🇸 fr 🇫🇷 gb 🇬🇧 uk 🇬🇧 it 🇮🇹 jp 🇯🇵 kr 🇰🇷 ru 🇷🇺 us 🇺🇸
wastebasket 🗑️ hot_pepper 🌶️ cheese_wedge 🧀 egg 🥚 bread 🍞 tropical_fish 🐠 whale 🐳
dolphin 🐬 octopus 🐙 crab 🦀 shark 🦈 wolf 🐺 fox_face 🦊 bear 🐻 panda_face 🐼 koala 🐨 tiger 🐯
cow 🐮 pig 🐷 frog 🐸 chicken 🐔 eagle 🦅 owl 🦉 mouse 🐭 rabbit 🐰 horse 🐴 hamster 🐹 spider 🕷️
ant 🐜 zebra_face 🦓 giraffe_face 🦒 rhinoceros 🦏 leopard 🐆 mountain ⛰️ beach_with_umbrella 🏖️
camping 🏕️ guitar 🎸 microphone 🎤 game_die 🎲 jigsaw 🧩 video_game 🎮 swimmer 🏊 surfer 🏄
bicyclist 🚴 weight_lifter 🏋️ person_climbing 🧗 moyai 🗿 statue_of_liberty 🗽 cactus 🌵
mushroom 🍄 maple_leaf 🍁 fallen_leaf 🍂 tornado 🌪️ snowman ☃️ droplet 💧 sweat_drops 💦 dash 💨
partly_sunny ⛅ rain_cloud 🌧️ thunder_cloud_and_rain ⛈️ ear 👂 nose 👃 tongue 👅 lips 👄 ninja 🥷
superhero 🦸 zombie 🧟 mermaid 🧜‍♀️ princess 👸 male-detective 🕵️‍♂️ sleuth_or_spy 🕵️
construction_worker 👷 cop 👮 person_doing_cartwheel 🤸 dancers 👯 people_hugging 🫂
busts_in_silhouette 👥 bust_in_silhouette 👤 standing_person 🧍`
    .split(/\s+/)
    .reduce<Array<[string, string]>>((pairs, token, index, tokens) => {
      if (index % 2 === 0) pairs.push([token, tokens[index + 1] ?? token]);
      return pairs;
    }, []),
);

const FLAG_SHORTCODE = /^flag-([a-z])([a-z])$/;
const FLAG_LETTER_OFFSET = 0x1f1e6 - 0x61;

function findEmoji(shortcode: string): string | undefined {
  const letters = FLAG_SHORTCODE.exec(shortcode)?.slice(1);
  if (letters === undefined) return EMOJI_BY_SHORTCODE.get(shortcode);
  return String.fromCodePoint(
    ...letters.map((letter) => letter.charCodeAt(0) + FLAG_LETTER_OFFSET),
  );
}

/**
 * Shows a Slack shortcode as its emoji, or as `:name:` for custom and unknown ones. Slack numbers
 * skin tones from 2, the lightest, to 6.
 */
export function slackShortcodeToEmoji(shortcode: string): string {
  const [base = shortcode, tone] = shortcode.split("::skin-tone-");
  const emoji = findEmoji(base);
  if (emoji === undefined) return `:${base}:`;
  return tone === undefined ? emoji : withSkinTone(emoji, Number(tone) - 1);
}

/** Finds the Slack shortcode of an emoji. */
export function slackEmojiToShortcode(emoji: string): string | undefined {
  return [...EMOJI_BY_SHORTCODE].find(([, known]) => known === emoji)?.[0];
}

const ALIAS = "alias:";

const MAX_ALIAS_HOPS = 4;

function isEmojiPicture(url: string): boolean {
  const { protocol, host } = URL.parse(url) ?? {};
  return protocol === "https:" && host === "emoji.slack-edge.com";
}

function resolveEmojiPictureUrl(targets: Record<string, unknown>, initial: string): string {
  let current = initial;
  for (let hop = 0; hop < MAX_ALIAS_HOPS && current.startsWith(ALIAS); hop += 1) {
    current = asString(targets[current.slice(ALIAS.length)]);
  }
  return current;
}

/** Lists the emoji a workspace made. Second names of standard emoji are left out. */
export async function fetchSlackOwnEmoji(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<OwnEmoji>> {
  const data = await slackPostForWorkspace({ method: "emoji.list", session, params: {}, deps });
  const targets = asRecord(data["emoji"]);
  return Object.entries(targets).flatMap(([name, value]) => {
    const pictureUrl = resolveEmojiPictureUrl(targets, asString(value));
    return isEmojiPicture(pictureUrl) ? [{ name, pictureUrl }] : [];
  });
}

/** Reads the picture of an emoji, or nothing when it cannot be had now. */
export async function fetchSlackEmojiPicture(
  url: string,
  signal?: AbortSignal,
): Promise<PersonPicture | undefined> {
  if (!isEmojiPicture(url)) return undefined;
  const response = await requestSlackPicture(url, undefined, signal);
  return response.ok ? readPictureResponse(response) : undefined;
}
