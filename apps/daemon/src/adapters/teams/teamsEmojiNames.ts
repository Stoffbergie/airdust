/** Every emoji Teams knows by a name of its own instead of by its code points. */
export const TEAMS_EMOJI_BY_NAME: ReadonlyMap<string, string> = new Map(
  `happyface 😃 grinningfacewithsmilingeyes 😄 sweatgrinning 😅 rofl 🤣 cwl 😂 smile 🙂
upsidedownface 🙃 meltingface 🫠 wink 😉 smileeyes 😊 angel 😇 inlove 🥰 hearteyes 😍 stareyes 🤩 kiss 😗
mmm ☺️ smilingfacewithtear 🥲 tongueout 😋 winktongueout 😜 squintingfacewithtongue 😝 giggle 🤭
handovermouth 🫢 peekingeye 🫣 lipssealed 🤫 think 🤔 salute 🫡 wonder 🤨 speechless 😐
expressionless 😑 blankface 😶 dottedlineface 🫥 faceinclouds 😶‍🌫️ smirk 😏 unamused 😒 dull 🙄
faceexhaling 😮‍💨 shaking 🫨 relieved 😌 pensive 😔 sleepy 😪 sleepingface 😴 ill 🤒 puke 🤮 shivering 🥶
hungover 🥱 facewithspiraleyes 😵‍💫 party 🥳 disguisedface 🥸 cool 😎 nerdy 🤓 confused 😕
diagonalmouth 🫤 worry 😧 blush 😊 faceholdingbacktears 🥹 fearful 😨 cry 😢 loudlycrying 😭
screamingfear 😱 veryconfused 😖 doh 😫 disappointed 😞 sweat 😓 weary 😩 angryface 😡 swear 🤬 devil 😈
skull 💀 poop 💩 ghost 👻 smilerobot 🤖 smilecat 😺 laughcat 😺 hearteyescat 😻 sadcat 😿 hearnoevil 🙉
seenoevil 🙈 speaknoevil 🙊 lips 💋 loveletter 💌 sparklingheart 💖 growingheart 💗 twohearts 💕
brokenheart 💔 heartonfire ❤️‍🔥 mendingheart ❤️‍🩹 heartpink 🩷 heartorange 🧡 heartyellow 💛
heartgreen 💚 heartblue 💙 heartlightblue 🩵 heartpurple 💜 heartbrown 🤎 heartblack 🖤 heartgrey 🩶
heartwhite 🤍 bomb 💣 speechbubble 💬 eyeinspeechbubble 👁️‍🗨️ coolcat 😎 cooldog 🐶 coolmonkey 😎
coolrobot 🤖 coolkoala 🐨 hearteyesdog 😍 hearteyesmonkey 😍 hearteyesrobot 😍 hearteyeskoala 😍
laughdog 😄 laughmonkey 😄 laughrobot 😄 laughkoala 😄 saddog 🙁 sadmonkey 🙁 sadrobot 🤖 sadkoala 🙁
dream 😌 headbang 😤 headphones 🎧 holidayspirit 🥳 idea 💡 movember 🧐 punch 🥊 rainbowsmile 🙂
wasntme 🙄 call 🤙 highfive ✋ hi 👋 rock 🤘 sarcastic 👏 selfie 🤳 tmi 🤫 emo 😑 nod 🙂 shake 🙁 ttm 😒
wait ✋ whew 😅 facepalm 🤦 fingerscrossed 🤞 clap 👏 thewave1 🙌 thewave2 🙌 thewave3 🙌 thewave4 🙌
thewave5 🙌 vulcansalute 🖖 rightwardshand 🫱 leftwardshand 🫲 palmdownhand 🫳 palmuphand 🫴
pushright 🫸 pushleft 🫷 ok 👌 pinchedfingers 🤌 victory ✌️ crossedfingers 🤞 fingerheart 🫰
pointleftindex 👈 pointrightindex 👉 pointdownindex 👇 pointupindex ☝️ poke 🫵 yes 👍 no 👎
raisedfist ✊ clappinghands 👏 handsinair 🙌 hearthands 🫶 handshake 🤝 praying 🙏 selfiehand 🤳
muscle 💪 anatomicalheart 🫀 lungs 🫁 bitinglip 🫦 dropthemic 🎤 fistbump 🤜🤛 smilebaby 👶 smileboy 👦
smilegirl 👧 person 🧑 smileman 👨 manbeard 🧔‍♂️ womanbeard 🧔‍♀️ smilewoman 👩 womancurlyhair 👩‍🦱
womanwhitehair 👩‍🦳 personwhitehair 🧑‍🦳 womanblondhair 👱‍♀️ manblondhair 👱‍♂️ oldwoman 👵
frowning 🙍 man_frowning 🙍‍♂️ womanfrowning 🙍‍♀️ pouting_face 🙎 man_pouting 🙎‍♂️
womanpouting 🙎‍♀️ man_gesturing_not_ok 🙅‍♂️ womangesturingno 🙅‍♀️ man_gesturing_ok 🙆‍♂️
womangesturingok 🙆‍♀️ person_tipping_hand 💁 man_tipping_hand 💁‍♂️ womantippinghand 💁‍♀️
happy_person_raising_one_hand 🙋 man_raising_hand 🙋‍♂️ womanraisinghand 🙋‍♀️ person_deaf 🧏
man_deaf 🧏‍♂️ woman_deaf 🧏‍♀️ bowing 🙇 bow 🙇‍♂️ thanks 🙇‍♀️ manfacepalming 🤦‍♂️
womanfacepalming 🤦‍♀️ shrug 🤷 manshrug 🤷‍♂️ womanshrug 🤷‍♀️ personhealthworker 🧑‍⚕️
manhealthworker 👨‍⚕️ womanhealthworker 👩‍⚕️ student 🧑‍🎓 manstudent 👨‍🎓 womanstudent 👩‍🎓
personteacher 🧑‍🏫 manteacher 👨‍🏫 womanteacher 👩‍🏫 personjudge 🧑‍⚖️ manjudge 👨‍⚖️ womanjudge 👩‍⚖️
personfarmer 🧑‍🌾 manfarmer 👨‍🌾 womanfarmer 👩‍🌾 personchef 🧑‍🍳 manchef 👨‍🍳 womanchef 👩‍🍳
personmechanic 🧑‍🔧 manmechanic 👨‍🔧 womanmechanic 👩‍🔧 personwelder 🧑‍🏭 manwelder 👨‍🏭
womanwelder 👩‍🏭 personofficeworker 🧑‍💼 officeworkermale 👨‍💼 officeworkerfemale 👩‍💼
personscientist 🧑‍🔬 manscientist 👨‍🔬 womanscientist 👩‍🔬 persondeveloper 🧑‍💻 mantechie 👨‍💻
womandeveloper 👩‍💻 personsinger 🧑‍🎤 man_singer 👨‍🎤 woman_singer 👩‍🎤 personartist 🧑‍🎨
manartist 👨‍🎨 womanartist 👩‍🎨 personpilot 🧑‍✈️ manpilot 👨‍✈️ womanpilot 👩‍✈️ personastronaut 🧑‍🚀
manastronaut 👨‍🚀 womanastronaut 👩‍🚀 personfirefighter 🧑‍🚒 manfirefighter 👨‍🚒
womanfirefighter 👩‍🚒 police_officer 👮 manpoliceofficer 👮‍♂️ womanpoliceofficer 👮‍♀️ detective 🕵️
man_detective 🕵️‍♂️ woman_detective 🕵️‍♀️ guard 💂 man_guard 💂‍♂️ woman_guard 💂‍♀️ ninja 🥷
construction_worker 👷 man_construction_worker 👷‍♂️ woman_construction_worker 👷‍♀️ personcrown 🫅
prince 🤴 princess 👸 man_wearing_turban 👳‍♂️ womanwearingturban 👳‍♀️ man_with_chinese_cap 👲
woman_with_head_scarf 🧕 personintuxedo 🤵 manintuxedo 🤵‍♂️ womanintuxedo 🤵‍♀️ personwithveil 👰
manwithveil 👰‍♂️ womanwithveil 👰‍♀️ womanpregnant 🤰 pregnantman 🫃 pregnant 🫄 breastfeeding 🤱
manbottlefeeding 👨‍🍼 bottlefeeding 🧑‍🍼 santa 🎅 mother_christmas 🤶 mxclaus 🧑‍🎄 personsuperhero 🦸
mansuperhero 🦸‍♂️ hero 🦸‍♀️ man_super_villain 🦹‍♂️ woman_super_villain 🦹‍♀️ wizard 🧙‍♂️
womanmage 🧙‍♀️ fairy 🧚 man_fairy 🧚‍♂️ woman_fairy 🧚‍♀️ vampire 🧛 dracula 🧛‍♂️ ladyvampire 🧛‍♀️
merperson 🧜 merman 🧜‍♂️ mermaid 🧜‍♀️ elf 🧝 manelf 🧝‍♂️ woman_elf 🧝‍♀️ mangenie 🧞‍♂️
womangenie 🧞‍♀️ personzombie 🧟 manzombie 🧟‍♂️ zombie 🧟‍♀️ troll 🧌 man_getting_face_massage 💆‍♂️
person_getting_haircut 💇 man_getting_haircut 💇‍♂️ woman_getting_haircut 💇‍♀️ pedestrian 🚶
manwalking 🚶‍♂️ woman_walking 🚶‍♀️ person_kneeling 🧎 man_kneeling 🧎‍♂️ woman_kneeling 🧎‍♀️
nonbinarystanding 🧍 manstanding 🧍‍♂️ womanstanding 🧍‍♀️ personwithprobingcane 🧑‍🦯
man_probing_cane 👨‍🦯 woman_probing_cane 👩‍🦯 personinmotorizedwheelchair 🧑‍🦼
man_in_motorized_wheelchair 👨‍🦼 woman_in_motorized_wheelchair 👩‍🦼 personinmanualwheelchair 🧑‍🦽
man_in_manual_wheelchair 👨‍🦽 woman_in_manual_wheelchair 👩‍🦽 runner 🏃 gottarun 🏃‍♂️ running 🏃‍♀️
dance 🕺 gran 👵 man_in_suit_levitating 🕴️ steam_room 🧖 man_steam_room 🧖‍♂️ woman_steam_room 🧖‍♀️
climber 🧗 man_climbing 🧗‍♂️ woman_climbing 🧗‍♀️ womanfencer 🤺 horse_racing 🏇 skier ⛷️
snowboarder 🏂 golfer 🏌️ mangolfing 🏌️‍♂️ woman_golfer 🏌️‍♀️ mansurfer 🏄‍♂️ womansurfer 🏄‍♀️
personrowingboat 🚣 manrowingboat 🚣‍♂️ woman_rowing_boat 🚣‍♀️ personswimming 🏊 manswimming 🏊‍♂️
woman_swimmer 🏊‍♀️ bouncing_ball ⛹️ man_bouncing_ball ⛹️‍♂️ woman_bouncing_ball ⛹️‍♀️ bartlett ⚽
womanfootball ⚽ weight_lifter 🏋️ manliftingweights 🏋️‍♂️ woman_weight_lifter 🏋️‍♀️ bike 🚴‍♂️
womanridingbike 🚴‍♀️ manmountainbiking 🚵‍♂️ woman_mountain_biking 🚵‍♀️ man_cartwheeling 🤸‍♂️
woman_cartwheeling 🤸‍♀️ manplayingwaterpolo 🤽‍♂️ woman_playing_water_polo 🤽‍♀️
manplayinghandball 🤾‍♂️ woman_playing_handball 🤾‍♀️ personjuggling 🤹 manjuggling 🤹‍♂️
woman_juggling 🤹‍♀️ lotus_position 🧘 maninlotusposition 🧘‍♂️ yoga 🧘‍♀️ womanbath 🛀
person_in_bed 🛌 peoplehugging 🫂 smilemonkey 🐵 monkey 🐒 orangutanscratching 🦧 smiledog 🐶 dog 🐕
foxhug 🦊 racoon 🦝 cat 🐈 blackcat 🐈‍⬛ lion 🦁 moose 🫎 donkey 🫏 unicornhead 🦄 reindeer 🦌 bison 🦬
pig 🐖 lamb 🐑 elephant 🐘 mammoth 🦣 bunnyhug 🐰 bunny 🐇 beaver 🦫 hedgehoghug 🦔 batsmile 🦇
polarbear 🐻‍❄️ koala 🐨 panda 🐼 sloth 🦥 penguin 🐧 dodo 🦤 feather 🪶 wingleft 🪽 wing 🪽
birdblack 🐦‍⬛ goose 🪿 tortoise 🐢 lizard 🦎 snake 🐍 win10 🦖 spoutingwhale 🐳 whale 🐋 dolphin 🐬
seal 🦭 fish 🐟 tropicalfish 🐠 octopus 🐙 coral 🪸 jellyfish 🪼 snail 🐌 butterfly 🦋 bug 🐛 bee 🐝
beetle 🪲 cricket 🦗 cockroach 🪳 spider 🕷️ fly 🪰 worm 🪱 hendance 🐔 penguinkiss 🐧 stingray 🙂
werewolfhowl 🐺 snowangel 🐵 cherryblossom 🌸 lotus 🪷 rose 🌹 wiltedflower 🥀 sunflower 🌻 flower 🌼
tulip 🌷 hyacinth 🪻 seedling 🌱 pottedplant 🪴 evergreentree 🌲 deciduoustree 🌳 palmtree 🌴 cactus 🌵
goodluck 🍀 fallingleaf 🍃 nest 🪹 nestwitheggs 🪺 grapes 🍇 watermelon 🍉 orange 🍊 lemon 🍋 banana 🍌
pineapple 🍍 apple 🍎 peach 🍑 cherries 🍒 strawberry 🍓 blueberries 🫐 olive 🫒 aubergine 🍆
bellpepper 🫑 beans 🫘 ginger 🫚 peapod 🫛 croissant 🥐 flatbread 🫓 cheese 🧀 chickenleg 🍗 burger 🍔
fries 🍟 pizzaslice 🍕 tamale 🫔 fondue 🫕 noodles 🍜 cookies 🍪 cake 🎂 cakeslice 🍰 cupcake 🧁 pie 🥧
coffee ☕ teapot 🫖 chai 🍵 champagne 🍾 redwine 🍷 drink 🍸 beer 🍺 cheers 🥂 pour 🫗 bubbletea 🧋 jar 🫙
avocadolove 🥑 turkey 🦃 desert 🏜️ island 🏝️ stone 🪨 wood 🪵 hut 🛖 house 🏠 statueofliberty 🗽
slide 🛝 steamtrain 🚂 ambulance 🚑 policecar 🚓 taxi 🚕 car 🚗 pickuptruck 🛻 truck 🚚 motorbike 🏍️
scooter 🛵 rickshaw 🛺 bicycle 🚲 kickscooter 🛴 skate 🛹 rollerskate 🛼 wheel 🛞 stopsign 🛑 buoy 🛟
plane ✈️ launch 🚀 holdon ⌛ sun 🌞 star ⭐ rain 🌧️ rainbow 🌈 umbrella ☔ snowflake ❄️
snowmanwithoutsnow ⛄ snegovik ☃️ fire 🔥 sandcastle 🏖️ cactuslove ❤ wfh 🏠 windturbine ♻
vegetablegarden ♻ electriccar ♻ europeafricainhand ♻ americainhand ♻ asiaaustraliainhand ♻ fan 🪭
shopping 🛍️ thongsandal 🩴 hairpick 🪮 militaryhelmet 🪖 lipstick 💄 ring 💍 diamond 💎 bell 🔔 music 🎵
headphone 🎧 accordion 🪗 guitar 🎸 longdrum 🪘 maracas 🪇 flute 🪈 phone 📱 telephonereceiver 📞
lowbattery 🪫 computer 💻 movie 🎬 camera 📸 coin 🪙 spiralcalendar 📆 oldkey 🗝️ boomerang 🪃
carpentrysaw 🪚 screwdriver 🪛 hook 🪝 ladder 🪜 crutch 🩼 xray 🩻 elevator 🛗 mirror 🪞 window 🪟
toilet 🚽 plunger 🪠 mousetrap 🪤 bucket 🪣 bubbles 🫧 toothbrush 🪥 cigarette 🚬 headstone 🪦 hamsa 🪬
placard 🪧 idcard 🪪 pumpkin 🎃 xmastree 🎄 fireworks 🎆 sparkler 🎇 gift 🎁 reminderribbon 🎗️ trophy 🏆
goldmedal 🥇 silvermedal 🥈 bronzemedal 🥉 soccerball ⚽ baseball ⚾ basketball 🏀 americanfootball 🏈
rugbyball 🏉 tennisball 🎾 bowlingball 🎳 cricketbatandball 🏏 lacrosse 🥍 boxingglove 🥊 flaginhole ⛳
target 🎯 eightball 🎱 magicwand 🪄 games 🎮 hug 🧸 pinata 🪅 glitterball 🪩 matreshka 🪆 sewingneedle 🪡
knot 🪢 ribbonred 🎗️ khanda 🪯 wifi 🛜 transgendersymbol ⚧️ equals 🟰 exclamationquestionmark ⁉️
cash 💲 recycle ♻️ keycapnumbersign #️⃣ keycapnumberasterisk *️⃣ keycapdigitzero 0️⃣
keycapdigitone 1️⃣ keycapdigittwo 2️⃣ keycapdigitthree 3️⃣ keycapdigitfour 4️⃣
keycapdigitfive 5️⃣ keycapdigitsix 6️⃣ keycapdigitseven 7️⃣ keycapdigiteight 8️⃣
keycapdigitnine 9️⃣
headshakingvertically2 🙂‍↕️ headshakinghorizontally2 🙂‍↔️ rainbowheart2 ❤️
personwalkingfacingright2 🚶‍➡️ personkneelingfacingright2 🧎‍➡️
personmotorwheelchairright2 🧑‍🦼‍➡️ personmanualwheelchairright2 🧑‍🦽‍➡️
personrunningfacingright2 🏃‍➡️ phoenix3 🐦‍🔥 trex 🦖 lime4 🍋‍🟩 brownmushroom4 🍄‍🟫
brokenchain8 ⛓️‍💥 50th_50 5️⃣0️⃣ 50th_butterfly 🦋 50th_card 5️⃣0️⃣♥️ 50th_chess ♟️
50th_cloud ☁️ 50th_cursor 🖱️ 50th_floppy 💾 50th_mail ✉️ 50th_paint 🎨 50th_rainbow 🌈
50th_slate 🎬 50th_win98 💽 50th_tree 🌳 50th_sun ☀️ 50th_smile 🙂 50th_search 🔍
50th_paintbucket 🎨 50th_msnbutterfly 🦋 50th_folder 📁 50th_explorer 🌐 50th_clippy 📎
50th_cd 💿 50th_camera 📷 1f9b0_redhaired 🧑‍🦰 1f9b1_curlyhaired 🧑‍🦱 1f9b2_bald 🧑‍🦲 face_massage 💆‍♀️`
    .split(/\s+/)
    .reduce<Array<[string, string]>>((pairs, token, index, tokens) => {
      if (index % 2 === 0) pairs.push([token, tokens[index + 1] ?? token]);
      return pairs;
    }, []),
);
