// A curated emoji set for the picker. Each entry is "emoji name keywords".

export interface EmojiCategory {
  id: string;
  label: string;
  icon: string;
  items: { e: string; n: string }[];
}

const RAW: [string, string, string, string][] = [
  [
    'smileys',
    'Smileys',
    '😀',
    `😀 grinning happy|😃 smiley happy|😄 smile happy|😁 grin|😆 laughing|😅 sweat smile|🤣 rofl rolling laughing|😂 joy tears laughing|🙂 slightly smiling|🙃 upside down|😉 wink|😊 blush smiling|😇 innocent halo|🥰 love hearts|😍 heart eyes love|🤩 star struck|😘 kiss|😗 kissing|😚 kissing closed|😙 kissing smiling|🥲 smiling tear|😋 yum tasty|😛 tongue|😜 winking tongue|🤪 zany crazy|😝 squinting tongue|🤑 money|🤗 hug hugging|🤭 hand over mouth oops|🤫 shush quiet|🤔 thinking hmm|🫡 salute|🤐 zipper mouth|🤨 raised eyebrow|😐 neutral|😑 expressionless|😶 no mouth|🫥 dotted face|😏 smirk|😒 unamused|🙄 eye roll|😬 grimace|😮‍💨 exhale|🤥 lying|😌 relieved|😔 pensive|😪 sleepy|🤤 drooling|😴 sleeping|😷 mask sick|🤒 thermometer sick|🤕 bandage hurt|🤢 nauseated|🤮 vomit|🤧 sneeze|🥵 hot|🥶 cold|🥴 woozy|😵 dizzy|🤯 mind blown|🤠 cowboy|🥳 party celebrate|🥸 disguise|😎 sunglasses cool|🤓 nerd|🧐 monocle|😕 confused|🫤 diagonal mouth|😟 worried|🙁 frowning|😮 open mouth wow|😯 hushed|😲 astonished|😳 flushed|🥺 pleading puppy|🥹 holding back tears|😦 frowning open|😧 anguished|😨 fearful|😰 anxious sweat|😥 sad relieved|😢 cry|😭 sob crying|😱 scream|😖 confounded|😣 persevere|😞 disappointed|😓 downcast sweat|😩 weary|😫 tired|🥱 yawn|😤 triumph huff|😡 pout angry|😠 angry|🤬 cursing|😈 smiling devil|👿 imp|💀 skull dead|💩 poop|🤡 clown|👻 ghost|👽 alien|🤖 robot|😺 smiley cat|😸 grinning cat|😹 joy cat|😻 heart eyes cat|🙈 see no evil monkey|🙉 hear no evil|🙊 speak no evil`,
  ],
  [
    'people',
    'People',
    '👋',
    `👋 wave hello bye|🤚 raised back hand|🖐️ hand fingers|✋ raised hand high five|🖖 vulcan|👌 ok|🤌 pinched fingers|🤏 pinching small|✌️ victory peace|🤞 crossed fingers luck|🫰 hand heart|🤟 love you|🤘 rock on|🤙 call me|👈 point left|👉 point right|👆 point up|👇 point down|☝️ index up|👍 thumbs up like yes|👎 thumbs down no|✊ fist|👊 punch fist bump|🤛 left fist|🤜 right fist|👏 clap applause|🙌 raised hands hooray|🫶 heart hands|👐 open hands|🤲 palms up|🤝 handshake deal|🙏 pray thanks please|✍️ writing|💅 nail polish|💪 muscle strong|🧠 brain|🫀 heart organ|👀 eyes look|👁️ eye|👅 tongue|👄 mouth|🫦 biting lip|👶 baby|🧒 child|👦 boy|👧 girl|🧑 person|👨 man|👩 woman|🧓 older person|👴 old man|👵 old woman|🙋 raising hand|🙇 bow|🤦 facepalm|🤷 shrug|💁 tipping hand|🙆 ok gesture|🙅 no gesture|🧑‍💻 technologist coder|🧑‍🍳 cook|🧑‍🎓 student|🧑‍🏫 teacher|🧑‍⚕️ health worker|🧑‍🚀 astronaut|🥷 ninja|🦸 superhero|🧙 mage wizard|🧚 fairy|💃 dancer|🕺 dancing man|👯 party dancers|🏃 running|🚶 walking|🧘 yoga|🛌 in bed sleep|👫 couple|💑 couple heart|👪 family`,
  ],
  [
    'hearts',
    'Hearts & symbols',
    '❤️',
    `❤️ red heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|🤎 brown heart|🩷 pink heart|🩵 light blue heart|💔 broken heart|❤️‍🔥 heart on fire|❤️‍🩹 mending heart|❣️ heart exclamation|💕 two hearts|💞 revolving hearts|💓 beating heart|💗 growing heart|💖 sparkling heart|💘 cupid arrow|💝 heart ribbon gift|💯 hundred perfect|💢 anger|💥 boom collision|💫 dizzy star|💦 sweat drops|💨 dash|🕳️ hole|💬 speech bubble|💭 thought bubble|🗯️ anger bubble|💤 zzz sleep|✨ sparkles|⭐ star|🌟 glowing star|⚡ zap lightning|🔥 fire lit|🎉 tada party|🎊 confetti|✅ check yes done|❌ cross no|⭕ circle|❗ exclamation|❓ question|‼️ double exclamation|⁉️ interrobang|⚠️ warning|🚫 prohibited|♻️ recycle|✔️ check mark|➕ plus|➖ minus|➗ divide|✖️ multiply|💲 dollar|🔔 bell|🔕 no bell|🎵 music note|🎶 notes|🔴 red circle|🟠 orange circle|🟡 yellow circle|🟢 green circle|🔵 blue circle|🟣 purple circle|⚫ black circle|⚪ white circle|🆗 ok button|🆒 cool button|🆕 new|🆓 free|🔝 top|🔜 soon`,
  ],
  [
    'nature',
    'Animals & nature',
    '🐶',
    `🐶 dog puppy|🐱 cat kitten|🐭 mouse|🐹 hamster|🐰 rabbit bunny|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|🐵 monkey|🐔 chicken|🐧 penguin|🐦 bird|🐤 chick|🦆 duck|🦅 eagle|🦉 owl|🦇 bat|🐺 wolf|🐴 horse|🦄 unicorn|🐝 bee|🐛 bug|🦋 butterfly|🐌 snail|🐞 ladybug|🐢 turtle|🐍 snake|🦖 dinosaur t-rex|🐙 octopus|🦑 squid|🦀 crab|🐠 tropical fish|🐬 dolphin|🐳 whale|🦈 shark|🐊 crocodile|🦓 zebra|🦒 giraffe|🐘 elephant|🦔 hedgehog|🐾 paw prints|🌵 cactus|🎄 christmas tree|🌲 evergreen|🌳 tree|🌴 palm tree|🌱 seedling|🌿 herb|☘️ shamrock|🍀 four leaf clover luck|🍁 maple leaf|🍂 fallen leaves autumn|🍄 mushroom|🌷 tulip|🌹 rose|🥀 wilted flower|🌺 hibiscus|🌸 cherry blossom|🌼 blossom|🌻 sunflower|🌞 sun face|🌝 moon face|🌛 crescent moon|⭐ star|🌙 moon|🌍 earth globe|🪐 planet|☀️ sun|⛅ partly cloudy|🌧️ rain|⛈️ storm|❄️ snowflake|☃️ snowman|🌈 rainbow|🌊 wave ocean|💧 droplet`,
  ],
  [
    'food',
    'Food & drink',
    '🍕',
    `🍏 green apple|🍎 apple|🍐 pear|🍊 orange tangerine|🍋 lemon|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🫐 blueberries|🍒 cherries|🍑 peach|🥭 mango|🍍 pineapple|🥥 coconut|🥝 kiwi|🍅 tomato|🥑 avocado|🍆 eggplant|🥦 broccoli|🌽 corn|🥕 carrot|🌶️ hot pepper chili|🥔 potato|🥐 croissant|🍞 bread|🥖 baguette|🧀 cheese|🥚 egg|🍳 cooking fried egg|🥞 pancakes|🧇 waffle|🥓 bacon|🍗 chicken leg|🍔 burger hamburger|🍟 fries|🍕 pizza|🌭 hot dog|🥪 sandwich|🌮 taco|🌯 burrito|🥗 salad|🍝 spaghetti pasta|🍜 ramen noodles|🍲 stew pot|🍛 curry|🍣 sushi|🍱 bento|🥟 dumpling|🍤 shrimp|🍚 rice|🍩 doughnut donut|🍪 cookie|🎂 birthday cake|🍰 cake slice|🧁 cupcake|🍫 chocolate|🍬 candy|🍭 lollipop|🍿 popcorn|🍦 ice cream|☕ coffee|🍵 tea|🧋 bubble tea|🥤 soda cup|🧃 juice box|🍺 beer|🍻 cheers beers|🥂 champagne toast|🍷 wine|🍸 cocktail|🍹 tropical drink|🍾 bottle popping|🥛 milk|🍯 honey`,
  ],
  [
    'activity',
    'Activities',
    '⚽',
    `⚽ soccer football|🏀 basketball|🏈 american football|⚾ baseball|🎾 tennis|🏐 volleyball|🏉 rugby|🎱 billiards|🏓 ping pong|🏸 badminton|🥅 goal|⛳ golf|🏹 archery|🎣 fishing|🥊 boxing|🥋 martial arts|⛸️ ice skate|🎿 ski|🏂 snowboard|🏋️ weight lifting gym|🚴 cycling bike|🏊 swimming|🏄 surfing|🧗 climbing|🏆 trophy winner|🥇 gold medal first|🥈 silver medal|🥉 bronze medal|🏅 medal|🎖️ military medal|🎗️ ribbon|🎫 ticket|🎟️ admission tickets|🎪 circus|🎭 theater|🎨 art palette|🎬 movie clapper|🎤 microphone sing|🎧 headphones|🎼 score music|🎹 piano|🥁 drum|🎷 saxophone|🎺 trumpet|🎸 guitar|🎻 violin|🎲 dice game|♟️ chess|🎯 bullseye target|🎳 bowling|🎮 video game controller|🕹️ joystick|🧩 puzzle|🪁 kite|🎈 balloon|🎁 gift present|🎀 ribbon bow|🪅 pinata`,
  ],
  [
    'travel',
    'Travel & places',
    '✈️',
    `🚗 car|🚕 taxi|🚌 bus|🚎 trolleybus|🏎️ race car|🚓 police car|🚑 ambulance|🚒 fire engine|🚚 truck|🚜 tractor|🛵 scooter|🏍️ motorcycle|🚲 bicycle|🛴 kick scooter|🚨 siren|🚆 train|🚇 metro|🚊 tram|✈️ airplane flight|🛫 departure|🛬 arrival|🚁 helicopter|🚀 rocket launch|🛸 ufo|⛵ sailboat|🚤 speedboat|🛳️ cruise ship|⚓ anchor|🗺️ map|🧭 compass|🏔️ mountain snow|⛰️ mountain|🌋 volcano|🏕️ camping|🏖️ beach|🏜️ desert|🏝️ island|🏟️ stadium|🏛️ classical building|🏠 house home|🏡 house garden|🏢 office building|🏥 hospital|🏦 bank|🏨 hotel|🏪 store shop|🏫 school|⛪ church|🕌 mosque|🕍 synagogue|🗼 tower|🗽 statue of liberty|🎡 ferris wheel|🎢 roller coaster|⛲ fountain|🌃 night city|🌆 cityscape dusk|🌅 sunrise|🌄 sunrise mountains|🌉 bridge night|🌌 milky way|🎆 fireworks|🎇 sparkler`,
  ],
  [
    'objects',
    'Objects',
    '💡',
    `⌚ watch|📱 phone mobile|💻 laptop computer|⌨️ keyboard|🖥️ desktop|🖨️ printer|🖱️ mouse computer|💾 floppy save|💿 cd|📷 camera photo|📸 camera flash|🎥 movie camera|📺 tv television|📻 radio|⏰ alarm clock|⏳ hourglass|📡 satellite|🔋 battery|🔌 plug|💡 bulb idea|🔦 flashlight|🕯️ candle|💸 money wings|💵 dollar banknote|💰 money bag|💳 credit card|💎 gem diamond|🔧 wrench|🔨 hammer|🛠️ tools|⚙️ gear settings|🔒 lock|🔓 unlocked|🔑 key|🗝️ old key|🚪 door|🛋️ couch|🛏️ bed|🧸 teddy bear|🛒 shopping cart|🎒 backpack|👓 glasses|🕶️ sunglasses|👔 tie|👕 t-shirt|👗 dress|👟 sneaker|👠 high heel|👑 crown|💄 lipstick|💍 ring|☂️ umbrella|✉️ envelope|📧 email|📦 package box|📝 memo note|📅 calendar|📌 pushpin|📎 paperclip|✂️ scissors|🖊️ pen|✏️ pencil|📚 books|📖 open book|🔍 magnifying glass search|🔗 link|📈 chart up|📉 chart down|📊 bar chart|🧪 test tube|🔬 microscope|🔭 telescope|💊 pill|💉 syringe|🩹 bandage|🧹 broom|🧺 basket|🧻 toilet paper|🧼 soap|🪴 potted plant|🗑️ trash`,
  ],
];

export const EMOJI_CATEGORIES: EmojiCategory[] = RAW.map(([id, label, icon, list]) => ({
  id,
  label,
  icon,
  items: list.split('|').map((entry) => {
    const space = entry.indexOf(' ');
    return { e: entry.slice(0, space), n: entry.slice(space + 1) };
  }),
}));

export const ALL_EMOJI = EMOJI_CATEGORIES.flatMap((c) => c.items);

const RECENT_KEY = 'parley:recent-emoji';

export function getRecentEmoji(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.slice(0, 24) : [];
  } catch {
    return [];
  }
}

export function pushRecentEmoji(e: string) {
  try {
    const next = [e, ...getRecentEmoji().filter((x) => x !== e)].slice(0, 24);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

const EMOJI_ONLY_RE = /^(?:\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*|\s)+$/u;

/** True for short messages made only of emoji (shown larger, like stickers). */
export function isJumboEmoji(text: string) {
  const t = text.trim();
  if (!t || t.length > 24 || !EMOJI_ONLY_RE.test(t)) return false;
  const count = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t.replace(/\s/g, ''))).length;
  return count >= 1 && count <= 3;
}
