// The Discord server for the browser builds (nfs2se.xyz, nfs3.xyz, nfs4.xyz, nfs5.xyz): its layout and
// texts. tools/discord/setup.mjs makes the server match this file; edit here and run it again.
//
// In texts, {#name} becomes a link to that channel and {@Role} a mention of that role.
// Each message is at most 2000 characters (Discord's limit; setup.mjs checks).

// The games. Adding one = a line here: it shows up in the forum tags, gets its channel, and is in
// the lists below (the texts that say something about each game are by hand). A tag is at most 20
// characters. dir: its checkout next to this repository (for changelog.mjs); repo: left out while the source
// isn't public; from: its first day in #changelog.
export const GAMES = [
  { tag: 'NFS II SE', emoji: '🟨', name: 'Need for Speed II: Special Edition', year: 1997, site: 'nfs2se.xyz', channel: 'nfs2se', repo: 'mrz944/nfs2se-web', dir: 'nfs2-webgl' },
  { tag: 'NFS III', emoji: '🟦', name: 'Need for Speed III: Hot Pursuit', year: 1998, site: 'nfs3.xyz', channel: 'nfs3', repo: 'mrz944/nfs3-web', dir: 'nfs3-webgl' },
  { tag: 'NFS4 High Stakes', emoji: '🟥', name: 'Need for Speed: High Stakes', year: 1999, site: 'nfs4.xyz', channel: 'nfs4', repo: 'mrz944/nfs4-web', dir: 'nfs4-webgl' },
  { tag: 'NFS5 Porsche', emoji: '🟩', name: 'Need for Speed: Porsche Unleashed', year: 2000, site: 'nfs5.xyz', channel: 'nfs5', dir: 'nfs5-webgl', from: '2026-12-28' },
];

export const SERVER = {
  name: 'NFS Classics Web',
  description: 'Classic Need for Speed PC games in your browser: nfs2se.xyz, nfs3.xyz, nfs4.xyz and nfs5.xyz. Fan project.',
  // Discord's own messages (a new member joined, boosts) go to this channel. Flags: 4 no setup
  // tips, 8 no "wave to say hi" button under join messages (members can't post there).
  systemChannel: 'welcome', systemChannelFlags: 4 | 8,
};

export const ROLES = [
  { key: 'Developer', color: 0xffd800, hoist: true, mod: true, owner: true },   // given to the server owner
  { key: 'Moderator', color: 0x3c6ef0, hoist: true, mod: true },
];

const gameTags = GAMES.map((g) => ({ name: g.tag, emoji: g.emoji }));
const siteList = GAMES.map((g) => `- **${g.name}** (${g.year}): <https://${g.site}>`).join('\n');

// Channels in display order. kind: category | text | announcement | forum | voice (limit: most
// people in it; voice channels have no topic).
// readonly: only Developer and Moderator post. staff: only they see it.
export const CHANNELS = [
  { key: 'info', kind: 'category', name: 'Start here' },
  { key: 'rules', kind: 'text', parent: 'info', name: 'rules', readonly: true, topic: 'Server rules and links to the games. Read before posting.' },
  { key: 'welcome', kind: 'text', parent: 'info', name: 'welcome', readonly: true, topic: 'New members show up here. Say hi in #general-english or #general-international.' },
  { key: 'changelog', kind: 'announcement', parent: 'info', name: 'changelog', readonly: true, topic: 'What changed on nfs2se.xyz, nfs3.xyz, nfs4.xyz and nfs5.xyz. Follow it to get updates in your own server.' },
  { key: 'faq', kind: 'text', parent: 'info', name: 'faq', readonly: true, topic: 'Common questions: browsers, game files, phones, controllers, online races.' },

  { key: 'community', kind: 'category', name: 'Community' },
  // was: older names, so a rename keeps the channel and its messages
  { key: 'general', kind: 'text', parent: 'community', name: 'general-english', was: ['general'], topic: 'In English: talk about the games, races, old memories. Other languages in #general-international. Bugs go to #bug-reports, ideas to #suggestions.' },
  { key: 'international', kind: 'text', parent: 'community', name: 'general-international', topic: 'Any language: find players who speak yours. Bugs go to #bug-reports, ideas to #suggestions.' },
  { key: 'help', kind: 'text', parent: 'community', name: 'help', topic: 'Stuck? Say which game, your browser and device, and what you see.' },
  ...GAMES.map((g) => ({ key: g.channel, kind: 'text', parent: 'community', name: g.channel })),   // one per game

  // racing together: find people here, talk while racing in the voice channels (limit: players per room)
  { key: 'race', kind: 'category', name: 'Race together', was: ['Voice Channels'] },
  { key: 'lfr', kind: 'text', parent: 'race', name: 'find-a-race', topic: 'Want to race online? Say which game, which track if you like, and when (with your time zone), and post the invite link of your room from the start page. Then hop into a voice channel. Daily race on every site at 20:00 Polish time, on nfs3.xyz at 13:00 too.' },
  { key: 'cups', kind: 'text', parent: 'race', name: 'tournaments', readonly: true, topic: 'Who won, and the new Weekly Cup on nfs3.xyz. Make your own: Play Online › Create Tournament.' },
  { key: 'lobby', kind: 'voice', parent: 'race', name: 'Lobby', was: ['General'] },
  { key: 'race1', kind: 'voice', parent: 'race', name: 'Race 1', limit: 8 },
  { key: 'race2', kind: 'voice', parent: 'race', name: 'Race 2', limit: 8 },

  { key: 'feedback', kind: 'category', name: 'Feedback' },
  { key: 'bugs', kind: 'forum', parent: 'feedback', name: 'bug-reports', requireTag: true, reaction: '👍',
    topic: [
      'One bug per post. Search first: if it is already here, add a 👍 and your details there.',
      'Pick the game tag and your device tag.',
      '',
      'Please include:',
      '- browser and version, device and operating system',
      '- what you did, what happened, what you expected',
      '- roughly when it happened, with your time zone (the site keeps a technical log of each session, which helps find the cause)',
      '- a screenshot or a short video if you can',
      '- for a crash: the error text the page shows',
    ].join('\n'),
    tags: [
      ...gameTags,
      { name: 'Windows', emoji: '🪟' }, { name: 'macOS', emoji: '🍎' }, { name: 'Linux', emoji: '🐧' },
      { name: 'Android', emoji: '🤖' }, { name: 'iPhone / iPad', emoji: '📱' },
      { name: 'Confirmed', emoji: '🔎', moderated: true }, { name: 'Fixed', emoji: '✅', moderated: true },
      { name: "Can't reproduce", emoji: '❔', moderated: true }, { name: 'Duplicate', emoji: '♻️', moderated: true },
    ] },
  { key: 'ideas', kind: 'forum', parent: 'feedback', name: 'suggestions', requireTag: true, reaction: '👍',
    topic: [
      'One idea per post. Search first: if it is already here, give it a 👍 and add to it.',
      'Pick the game tag (or Website for the pages, lobby and online rooms).',
      'Say what you would like and why. Ideas that change how the original games drive are unlikely: the point is the real game, as it was.',
    ].join('\n'),
    tags: [
      ...gameTags, { name: 'Website', emoji: '🌐' },
      { name: 'Planned', emoji: '🗓️', moderated: true }, { name: 'Done', emoji: '✅', moderated: true }, { name: 'Not planned', emoji: '🚫', moderated: true },
    ] },

  { key: 'staff', kind: 'category', name: 'Staff', staff: true },
  { key: 'modchat', kind: 'text', parent: 'staff', name: 'mod-chat', staff: true, topic: 'Moderators only. Discord sends its Community notices here.' },
];

// Messages kept in the read-only channels, in order. setup.mjs edits them in place on later runs.
export const MESSAGES = {
  rules: [
`# Welcome to NFS Classics Web
Classic Need for Speed PC games, recompiled to run in your browser. No emulator and no remake: the original game code, translated to WebAssembly, with online races added.

${siteList}

-# Fan project, not affiliated with or endorsed by Electronic Arts. Need for Speed is a trademark of Electronic Arts.

**Where to go**
- {#faq}: common questions, read this first
- {#help}: stuck? ask here
- {#bug-reports}: something broken? one post per bug
- {#suggestions}: ideas for the games and the sites
- {#changelog}: what changed, follow it for updates
- {#find-a-race}: find players for an online race, then talk in the voice channels while you race
- ${GAMES.map((g) => `{#${g.channel}}`).join(', ')}: talk about one game
- {#general-english}: everything else, in English
- {#general-international}: everything else, in any language
- {#welcome}: new members arriving`,

`# Rules
**1. Be decent.** No harassment, hate speech, slurs or personal attacks. Argue with ideas, not people.
**2. English in the public channels**, so everyone can follow. Any language is welcome in {#general-international}.
**3. Right channel.** Questions in {#help}, bugs in {#bug-reports}, ideas in {#suggestions}.
**4. No piracy.** Don't share or ask for game downloads, ISOs, cracks or CD keys.
**5. No spam or ads.** No self-promotion, no invite links to other servers, no unsolicited DMs.
**6. Nothing NSFW** or shocking, including names and avatars.
**7. Race fair.** Don't post faked lap records, don't grief online rooms, don't impersonate other players or the staff.
**8. Follow Discord's rules:** <https://discord.com/terms> and <https://discord.com/guidelines>.

Moderators may remove posts and mute, kick or ban to keep the place friendly. Questions about moderation: ask a {@Moderator}.`,
  ],

  faq: [
`# FAQ
**What is this?**
The original PC games, statically recompiled: their x86 code is translated to C and then WebAssembly, so the real game logic, handling, AI and sound run in your browser. Windows, DirectX, the 3dfx Voodoo card and the network are replaced by a small runtime for the web.
${siteList}

**Do I need my own copy of the game?**
No. On all four sites the game files download once (350 to 530 MB) into your browser's private storage. After that, Play is one click.

**Which browsers work?**
Recent Chrome, Edge, Firefox or Safari, with WebGL 2. A desktop or laptop gives the best results. If the page says WebGL 2 is missing or the game runs very slowly, turn on hardware acceleration in your browser's settings.

**Can I play on a phone or tablet?**
Yes, every game has on-screen touch controls: turn the phone sideways. On iPhone, Safari can't go fullscreen; use Share → **Add to Home Screen** and play from that icon (the game downloads once more there).

**Gamepads and wheels?**
- **NFS II SE, NFS III and NFS4:** turn on *Gamepads and wheels* in Options and press a button on the controller when the page asks for it. The left stick steers, the triggers are gas and brake.
- **NFS5 Porsche:** plug it in and drive, rumble included. Options lists the buttons.`,

`**How do online races work?**
Open *Play Online*. **Quick Race** finds you a room, or make your own and share its invite link. Click **Ready**: when at least two players are ready, the race starts by itself. Up to 8 players per room. Look for others in {#find-a-race}.

**Is there a daily race?**
Yes, on every site at 20:00 Polish time (CET/CEST), and on nfs3.xyz at 13:00 too. The start page shows it in your own time and can notify you 10 minutes before.

**Lap records?**
Every site lists each player's best laps per track. Your name and laps belong to you: change the name any time and your records follow. To race as you on another device, use **Use on another device** under Your name: its 8 words (your passphrase) bring your name and laps there. Each site has its own. Your player id, never the passphrase, is in the site's technical logs, so problems you report can be found.

**Where are my saves and settings?**
In your browser's storage for that site, together with the game files. Clearing the site's data deletes them, and the game downloads again.

**It stutters or runs slowly.**
Close other heavy tabs, plug in your laptop, check hardware acceleration is on. Options has an FPS counter. If it stays bad, post in {#help} with your browser, device and FPS.

**Something broke.**
Post in {#bug-reports} with the game and device tags. The more detail, the faster the fix.

**Is the source code available?**
Yes, for the runtime and the pages of ${GAMES.filter((g) => g.repo).map((g) => `${g.tag}: <https://github.com/${g.repo}>`).join(' · ')}. The games' own code and data aren't in the repositories.`,
  ],
};

// AutoMod rules (Discord's built-in filters), kept by name.
export const AUTOMOD = [
  { name: 'Mention spam', trigger_type: 5, trigger_metadata: { mention_total_limit: 6, mention_raid_protection_enabled: true } },
  { name: 'Suspected spam', trigger_type: 3, trigger_metadata: {} },
  { name: 'Slurs and sexual content', trigger_type: 4, trigger_metadata: { presets: [2, 3] } },
];
