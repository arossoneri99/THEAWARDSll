// v4.8 — the motion catalog: every selectable way a character moves and speaks, with stable ids.
//
// ONE source for the website's «الحركة والتعبير» editor, the published record's `movement` profile and the Program.
// `tools/v48/gen_motion.mjs` writes it out as `motion.json` (program/assets/motion/ and handoff/website/catalog/motion/).
// Pure data + pure functions: no import, no Node / DOM API, so the site can carry a verbatim copy.
//
// RULES
//   * An id, once published, never changes its meaning and is never removed (a retired option keeps its id and maps
//     to its replacement through `alias`).
//   * A record's `movement` is optional and every field in it is optional. Nothing chosen = today's behaviour: the
//     show picks for that person (seeded by who they are and what they wear), so a hall of older avatars stays varied.
//   * A choice is a PREFERENCE that the show honours when the person, the garment and the seat allow it (`needs`);
//     otherwise the option's `fallback` chain is tried, then the show's own pick. A choice never triggers anything:
//     the reveal cue, the applause cue and the speech cue of the ceremony do.

export const MOVEMENT_VERSION = 1;                 // `movement.version` of the published record
export const MOTION_CATALOG_VERSION = '2026.12.3'; // moves with the avatar catalog version

/** Slots in editor order. `moments` = where the slot is seen in «جرّب شخصيتك في الحفل». */
export const SLOTS = [
  { id: 'walk', ar: 'المشية', en: 'Walk', view: 'body', moments: ['enter', 'toSeat', 'toMic', 'back'], hintAr: 'الدخول من الباب، بين الصفوف، وإلى المسرح' },
  { id: 'sit', ar: 'الجلسة', en: 'Sitting', view: 'body', moments: ['sit'], hintAr: 'كيف تجلس وأنت تستمع' },
  { id: 'listen', ar: 'الإنصات والجار', en: 'Listening', view: 'head', moments: ['sit'], hintAr: 'نظرتك للمقدّم وردّة فعلك حين يفوز من بجانبك' },
  { id: 'clapSeated', ar: 'التصفيق جالساً', en: 'Seated applause', view: 'body', moments: ['applaud'], hintAr: 'تصفيقك من مقعدك' },
  { id: 'clapStanding', ar: 'التصفيق واقفاً', en: 'Standing applause', view: 'body', moments: ['applaud'], hintAr: 'حين تقف القاعة' },
  { id: 'hearName', ar: 'لحظة سماع اسمك', en: 'Hearing your name', view: 'head', moments: ['hear'], hintAr: 'ردّة فعلك لو أُعلن اسمك فائزاً' },
  { id: 'rise', ar: 'القيام', en: 'Standing up', view: 'body', moments: ['stand'], hintAr: 'كيف تقوم من مقعدك' },
  { id: 'greet', ar: 'تحية القاعة', en: 'Greeting the room', view: 'body', moments: ['stand'], hintAr: 'تحيتك للجمهور بعد أن تقف' },
  { id: 'trophy', ar: 'مع الكأس', en: 'With the trophy', view: 'body', moments: ['trophy'], hintAr: 'ماذا تفعل بالكأس حين تستلمه' },
  { id: 'pose', ar: 'الصورة الرسمية', en: 'Official photo', view: 'head', moments: ['pose'], hintAr: 'وقفتك في صورة الفائز' },
  { id: 'speech', ar: 'أسلوب الكلام', en: 'Speaking', view: 'head', moments: ['speak'], hintAr: 'وجهك ورأسك ويداك وأنت تلقي كلمتك' },
];

// `needs` keys: long (hem to the shoes) · cloak (bisht) · jacket · neighbour (a person beside the seat)
// Clip names are those of program/assets/anim (anim_library.json + anim_styles48.json).

export const OPTIONS = {
  // ---- walk: `clip` (fitted garments) / `robe` (long garments); `stop` / `start` take `_r` for the other foot.
  //      `tempo` scales the shared clips (stairs, row side-step, turns); `settle` = seconds the arrival takes to come to rest.
  walk: [
    { id: 'walk_formal', ar: 'رسمية', en: 'Formal', hintAr: 'خطوة موزونة ويدان هادئتان', clip: 'walk', robe: 'walk_robe', start: 'walk_start', stop: 'walk_stop', tempo: 1.0, settle: 0.5 },
    { id: 'walk_calm', ar: 'هادئة', en: 'Calm', hintAr: 'خطوة قصيرة متمهّلة، الكتفان مرتاحان', clip: 'walk48_calm', robe: 'walk48_calm_robe', start: 'walk_start', stop: 'stop48_calm', tempo: 0.92, settle: 0.8 },
    { id: 'walk_confident', ar: 'واثقة', en: 'Confident', hintAr: 'صدر مرفوع، خطوة واسعة، وتوقّف حاسم', clip: 'walk48_confident', robe: 'walk48_confident_robe', start: 'walk_start', stop: 'stop48_confident', tempo: 1.0, settle: 0.45 },
    { id: 'walk_energetic', ar: 'حماسية', en: 'Energetic', hintAr: 'سريعة ونابضة، الذراعان يتحركان بحرية', clip: 'walk48_energetic', robe: 'walk48_energetic_robe', start: 'walk_start', stop: 'stop48_energetic', tempo: 1.12, settle: 0.4 },
    { id: 'walk_easy', ar: 'عفوية', en: 'Easygoing', hintAr: 'مرتخية بتمايل خفيف', clip: 'walk48_easy', robe: 'walk48_easy_robe', start: 'walk_start', stop: 'stop48_easy', tempo: 0.98, settle: 0.65 },
  ],
  // ---- sit: the resting posture (`clip`), and how alive it is (`idleSpeed`)
  sit: [
    { id: 'sit_upright', ar: 'منتصبة', en: 'Upright', hintAr: 'ظهر مستقيم ويدان على الفخذين', clip: 'sit_idle_a', idleSpeed: 1.0 },
    { id: 'sit_relaxed', ar: 'مرتاحة', en: 'Relaxed', hintAr: 'متّكئ للخلف وساعد على المسند', clip: 'sit_idle_b', idleSpeed: 0.95, needs: { long: false }, fallback: ['sit_ankles', 'sit_upright'] },
    { id: 'sit_forward', ar: 'متحفّزة', en: 'Leaning in', hintAr: 'مائل للأمام ويداك متشابكتان', clip: 'sit_idle_c', idleSpeed: 1.08, needs: { long: false, cloak: false }, fallback: ['sit_upright'] },
    { id: 'sit_ankles', ar: 'هادئة', en: 'Ankles crossed', hintAr: 'كاحلان متقاطعان ويدان في الحِجر', clip: 'sit_idle_d', idleSpeed: 0.92 },
    { id: 'sit_elegant', ar: 'أنيقة', en: 'Elegant', hintAr: 'ركبتان متلاصقتان ويدان مطويتان', clip: 'sit_idle_e', idleSpeed: 0.95 },
  ],
  // ---- listen: `attention` 0..1 how closely the head follows the presenter · `glance` seconds between looks around ·
  //      `nb` the reaction when the person beside you wins ('turn' sit_turn · 'delight' nb43_delight · 'lean' nb43_lean) ·
  //      `nod` nods per minute while a presenter speaks
  listen: [
    { id: 'listen_attentive', ar: 'منتبه', en: 'Attentive', hintAr: 'عيناك على المقدّم، وتلتفت لجارك بيد مفتوحة', attention: 0.9, glance: 14, nb: 'turn', nod: 2 },
    { id: 'listen_reserved', ar: 'رزين', en: 'Reserved', hintAr: 'هدوء ونظرات قليلة، وإيماءة لجارك', attention: 0.7, glance: 18, nb: 'turn', nod: 1, nbScale: 0.7 },
    { id: 'listen_warm', ar: 'ودود', en: 'Warm', hintAr: 'تبتسم كثيراً وتفرح لجارك بيديك', attention: 0.75, glance: 9, nb: 'delight', nod: 3 },
    { id: 'listen_close', ar: 'قريب', en: 'Close', hintAr: 'تميل على جارك وتربّت عليه', attention: 0.6, glance: 7, nb: 'lean', nod: 2 },
  ],
  // ---- applause: `clip`; `speed` = the middle of the person's own tempo range (each person still gets their own phase,
  //      start delay and ±7 % tempo, so a row with one style never claps on the same frame); `warm` = how much they smile
  clapSeated: [
    { id: 'clap_fingertips', ar: 'بأطراف الأصابع', en: 'Fingertips', hintAr: 'تصفيق مهذّب خفيف', clip: 'clap43_d', speed: 1.0, warm: 0.6 },
    { id: 'clap_relaxed', ar: 'مرتاح', en: 'Relaxed', hintAr: 'كفّ بكفّ فوق الحِجر', clip: 'clap43_b', speed: 1.0, warm: 0.7 },
    { id: 'clap_full', ar: 'كامل', en: 'Full', hintAr: 'تصفيق واضح أمام الصدر', clip: 'clap43_a', speed: 1.0, warm: 0.8 },
    { id: 'clap_energetic', ar: 'حماسي', en: 'Energetic', hintAr: 'عالٍ وسريع والجسم معه', clip: 'clap43_c', speed: 1.04, warm: 1.0 },
  ],
  clapStanding: [
    { id: 'clap_stand_composed', ar: 'وقور', en: 'Composed', hintAr: 'منخفض ومتمهّل', clip: 'clap43_stand_b', speed: 1.0, warm: 0.65 },
    { id: 'clap_stand_fingertips', ar: 'بأطراف الأصابع', en: 'Fingertips', hintAr: 'خفيف ومهذّب', clip: 'clap48_stand_d', speed: 1.0, warm: 0.6 },
    { id: 'clap_stand_full', ar: 'كامل', en: 'Full', hintAr: 'كفّ بكفّ أمام الصدر', clip: 'clap43_stand_a', speed: 1.0, warm: 0.8 },
    { id: 'clap_stand_energetic', ar: 'حماسي', en: 'Energetic', hintAr: 'فوق الصدر وبكل الجسم', clip: 'clap48_stand_c', speed: 1.05, warm: 1.0 },
  ],
  // ---- hearName: `seated` = the id in src/shared/celebrate.js SEATED (clip seat43_<seated>[_l|_r]); its `needs` are
  //      repeated here so the editor can grey out what the outfit cannot do; `ends: 'fwd'` = the reaction ends leaning over the
  //      feet, so only the quick rise can follow it
  hearName: [
    { id: 'hear_surprised', ar: 'مفاجأة', en: 'Surprised pause', hintAr: 'تتجمّد لحظة ثم تبتسم', seated: 'stunned' },
    { id: 'hear_grateful', ar: 'امتنان', en: 'Grateful', hintAr: 'يدك على صدرك وتشكر من بجانبك', seated: 'grateful', needs: { neighbour: true }, fallback: ['hear_composed'] },
    { id: 'hear_shy', ar: 'خجل', en: 'Shy smile', hintAr: 'تنظر للأسفل مبتسماً ثم ترفع رأسك', seated: 'shy' },
    { id: 'hear_confident', ar: 'ثقة', en: 'Confident nod', hintAr: 'نَفَس هادئ وإيماءة العارف', seated: 'confident' },
    { id: 'hear_excited', ar: 'حماس', en: 'Excited', hintAr: 'تندفع للأمام وقبضتاك مشدودتان', seated: 'energetic', ends: 'fwd', needs: { long: false }, fallback: ['hear_me', 'hear_relief'] },
    { id: 'hear_disbelief', ar: 'ذهول', en: 'Disbelief', hintAr: 'يدك على فمك: «أنا؟ معقول؟»', seated: 'disbelief', needs: { cloak: false }, fallback: ['hear_surprised'] },
    { id: 'hear_relief', ar: 'ارتياح', en: 'Relief', hintAr: 'زفرة طويلة ثم ضحكة', seated: 'relief' },
    { id: 'hear_composed', ar: 'وقار', en: 'Composed', hintAr: 'تغمض عينيك لحظة وتومئ', seated: 'composed' },
    { id: 'hear_me', ar: '«أنا؟»', en: 'Who, me?', hintAr: 'تشير إلى صدرك وتلتفت لجارك', seated: 'me' },
  ],
  // ---- rise: `rises` = ids in celebrate.js RISES, best first; the seat decides among them (free armrests, long hem)
  rise: [
    { id: 'rise_breath', ar: 'بتمهّل', en: 'After a breath', hintAr: 'تأخذ نَفَساً ثم تقوم بهدوء', rises: ['breath', 'breathgather', 'thighs', 'gather'] },
    { id: 'rise_steady', ar: 'بثبات', en: 'Steady', hintAr: 'تستند وتقوم بثقة', rises: ['armrests', 'onearm', 'thighs', 'gatherarm', 'gather'] },
    { id: 'rise_quick', ar: 'بسرعة', en: 'Quick', hintAr: 'تقفز واقفاً', rises: ['quick', 'quickup'], needs: { long: false }, fallback: ['rise_steady'] },
  ],
  // ---- greet: `greet` = the id in celebrate.js GREETS (clip greet43_<greet>[_l|_r]); played once the person stands clear of the seat
  greet: [
    { id: 'greet_wave', ar: 'تلويحة', en: 'Wave', hintAr: 'تلوّح بيد واحدة', greet: 'wave' },
    { id: 'greet_heart', ar: 'يد على القلب', en: 'Hand on heart', hintAr: 'يدك على قلبك وانحناءة خفيفة', greet: 'heart' },
    { id: 'greet_nod', ar: 'إيماءة', en: 'Nod', hintAr: 'يداك منخفضتان وإيماءة للمقدّمين', greet: 'nod' },
    { id: 'greet_fist', ar: 'قبضة النصر', en: 'Fist pump', hintAr: 'قبضة واحدة قصيرة', greet: 'fist', needs: { long: false }, fallback: ['greet_wave'] },
    { id: 'greet_button', ar: 'زرّ الجاكيت', en: 'Button the jacket', hintAr: 'تُغلق زرّ الجاكيت وتحيّي الشرفة', greet: 'button', needs: { jacket: true }, fallback: ['greet_nod'] },
    { id: 'greet_bisht', ar: 'تعديل البشت', en: 'Settle the bisht', hintAr: 'تعدّل البشت على كتفيك وتومئ', greet: 'bisht', needs: { cloak: true }, fallback: ['greet_nod'] },
  ],
  // ---- trophy: `ack` = the id in src/shared/trophyAck.js (clip cup_ack_<ack>_m for the miniature in the right hand,
  //      _g for the full-size cup in both hands: the grand cup always keeps both hands)
  trophy: [
    { id: 'ack_chest', ar: 'إلى الصدر', en: 'To the chest', hintAr: 'تضمّه إلى صدرك وتومئ للمقدّم', ack: 'toChest' },
    { id: 'ack_balcony', ar: 'إلى الأعلى', en: 'Raised high', hintAr: 'ترفعه نحو الشرفة', ack: 'toBalcony' },
    { id: 'ack_room', ar: 'للقاعة', en: 'Shown to the room', hintAr: 'تعرضه على القاعة من جانب إلى جانب', ack: 'toRoom' },
    { id: 'ack_cherish', ar: 'لحظة تأمّل', en: 'A quiet look', hintAr: 'تنظر إليه لحظة ثم ترفع عينيك', ack: 'cherish' },
  ],
  // ---- pose (the official photo): numbers the portrait applies on top of its fitted grip —
  //      `smile` 0..1 · `tilt` head roll in degrees (toward the cup side) · `chin` head pitch in degrees (+ = up) ·
  //      `turn` chest yaw in degrees away from the lens · `brow` 0..1
  pose: [
    { id: 'pose_classic', ar: 'كلاسيكية', en: 'Classic', hintAr: 'نظرة للعدسة وابتسامة هادئة', smile: 0.45, tilt: 0, chin: 0, turn: 0, brow: 0.05 },
    { id: 'pose_smile', ar: 'ابتسامة عريضة', en: 'Big smile', hintAr: 'ابتسامة واسعة وميلة رأس', smile: 0.9, tilt: 5, chin: 1, turn: 0, brow: 0.2 },
    { id: 'pose_proud', ar: 'فخر', en: 'Proud', hintAr: 'ذقن مرفوع وكتف للأمام', smile: 0.3, tilt: 0, chin: 5, turn: 10, brow: 0 },
    { id: 'pose_humble', ar: 'تواضع', en: 'Humble', hintAr: 'رأس منحنٍ قليلاً وابتسامة خجولة', smile: 0.55, tilt: -3, chin: -4, turn: 0, brow: 0.1 },
  ],
  // ---- speech: the DELIVERY only (timing always follows the recording) —
  //      `jaw` gain on the mouth shapes · `head` amplitude of head movement · `nod` chance of a nod on a phrase start ·
  //      `gesture` [min, max] seconds between hand gestures (null = hands stay joined) · `brow` accent strength ·
  //      `gestures` clips used with free hands; with the miniature only the free (left) hand gestures; none with the grand cup
  speech: [
    { id: 'speech_calm', ar: 'هادئ', en: 'Calm', hintAr: 'وجه هادئ ويدان ثابتتان', jaw: 0.85, head: 0.45, nod: 0.25, gesture: null, brow: 0.3, blink: 1.1, gestures: [] },
    { id: 'speech_conversational', ar: 'حواري', en: 'Conversational', hintAr: 'إيماءات طبيعية ويد واحدة تشرح أحياناً', jaw: 1.0, head: 0.8, nod: 0.45, gesture: [3.5, 7.0], brow: 0.6, blink: 1.0, gestures: ['mic_talk_a', 'mic_talk_b'] },
    { id: 'speech_expressive', ar: 'معبّر', en: 'Expressive', hintAr: 'وجه حيّ ويدان تتكلمان معك', jaw: 1.12, head: 1.15, nod: 0.6, gesture: [1.8, 4.0], brow: 1.0, blink: 0.9, gestures: ['mic_talk_a', 'mic_talk_b', 'talk48_both', 'talk48_open'] },
  ],
};

/** Complete personalities: choosing one fills every slot; each slot stays editable on its own afterwards. */
export const PRESETS = [
  { id: 'calm', ar: 'هادئ', en: 'Calm', hintAr: 'وقور ومتمهّل، يأخذ نَفَساً قبل كل شيء',
    slots: { walk: 'walk_calm', sit: 'sit_ankles', listen: 'listen_reserved', clapSeated: 'clap_fingertips', clapStanding: 'clap_stand_composed', hearName: 'hear_grateful', rise: 'rise_breath', greet: 'greet_heart', trophy: 'ack_chest', pose: 'pose_humble', speech: 'speech_calm' } },
  { id: 'confident', ar: 'واثق', en: 'Confident', hintAr: 'صدر مرفوع وخطوة تعرف طريقها',
    slots: { walk: 'walk_confident', sit: 'sit_relaxed', listen: 'listen_attentive', clapSeated: 'clap_full', clapStanding: 'clap_stand_full', hearName: 'hear_confident', rise: 'rise_steady', greet: 'greet_button', trophy: 'ack_balcony', pose: 'pose_proud', speech: 'speech_conversational' } },
  { id: 'energetic', ar: 'حماسي', en: 'Energetic', hintAr: 'سريع ومتحمّس ويحتفل بكل جسمه',
    slots: { walk: 'walk_energetic', sit: 'sit_forward', listen: 'listen_warm', clapSeated: 'clap_energetic', clapStanding: 'clap_stand_energetic', hearName: 'hear_excited', rise: 'rise_quick', greet: 'greet_fist', trophy: 'ack_room', pose: 'pose_smile', speech: 'speech_expressive' } },
  { id: 'easy', ar: 'عفوي', en: 'Easygoing', hintAr: 'مرتاح وتلقائي كأنه بين أصحابه',
    slots: { walk: 'walk_easy', sit: 'sit_relaxed', listen: 'listen_close', clapSeated: 'clap_relaxed', clapStanding: 'clap_stand_full', hearName: 'hear_me', rise: 'rise_steady', greet: 'greet_wave', trophy: 'ack_cherish', pose: 'pose_smile', speech: 'speech_conversational' } },
];

/** What the EDITOR previews for a slot nobody chose (the show itself keeps its own seeded pick for such a slot). */
export const PREVIEW_DEFAULTS = { walk: 'walk_formal', sit: 'sit_upright', listen: 'listen_attentive', clapSeated: 'clap_full', clapStanding: 'clap_stand_full', hearName: 'hear_surprised', rise: 'rise_steady', greet: 'greet_wave', trophy: 'ack_chest', pose: 'pose_classic', speech: 'speech_conversational' };

// ------------------------------------------------------------------------------------------------ mouth shapes
/** The facial shape keys the speech uses (the kit's expression keys; `mouthClose` and `mouthFV` are new in 2026.12.3). */
export const MOUTH_SHAPES = ['jawOpen', 'mouthO', 'mouthE', 'mouthClose', 'mouthFV'];
/**
 * Visemes: id → weights of MOUTH_SHAPES, and how the shape is reached.
 *   `in` / `out` seconds to blend in / out · `hold` minimum seconds at full weight (closures must be SEEN) ·
 *   `lead` seconds the shape starts before its sound (lips close before the burst of a ب).
 * Arabic letters each one stands for are in `letters` (tools/v48 use them to build a timed track from a text).
 */
export const VISEMES = {
  sil: { w: [0, 0, 0, 0, 0], in: 0.12, out: 0.10, hold: 0, lead: 0, letters: '' },
  PP: { w: [0, 0, 0, 1, 0], in: 0.055, out: 0.06, hold: 0.06, lead: 0.03, letters: 'مب' },
  FF: { w: [0.06, 0, 0.1, 0, 1], in: 0.06, out: 0.07, hold: 0.05, lead: 0.02, letters: 'ف' },
  TH: { w: [0.16, 0, 0.3, 0, 0], in: 0.07, out: 0.08, hold: 0, lead: 0, letters: 'ثذظ' },
  DD: { w: [0.18, 0, 0.2, 0, 0], in: 0.06, out: 0.07, hold: 0, lead: 0, letters: 'تدطضنل' },
  kk: { w: [0.26, 0, 0.08, 0, 0], in: 0.07, out: 0.08, hold: 0, lead: 0, letters: 'كقغخ' },
  CH: { w: [0.16, 0.5, 0, 0, 0], in: 0.07, out: 0.08, hold: 0, lead: 0, letters: 'شج' },
  SS: { w: [0.07, 0, 0.5, 0, 0], in: 0.06, out: 0.07, hold: 0, lead: 0, letters: 'سزص' },
  RR: { w: [0.2, 0.16, 0, 0, 0], in: 0.06, out: 0.07, hold: 0, lead: 0, letters: 'ر' },
  HH: { w: [0.38, 0, 0.05, 0, 0], in: 0.07, out: 0.08, hold: 0, lead: 0, letters: 'هحعءأإآؤئ' },
  aa: { w: [0.72, 0, 0.12, 0, 0], in: 0.08, out: 0.09, hold: 0, lead: 0, letters: 'اَىآ' },
  ih: { w: [0.24, 0, 0.72, 0, 0], in: 0.08, out: 0.09, hold: 0, lead: 0, letters: 'يِ' },
  ou: { w: [0.24, 0.85, 0, 0, 0], in: 0.08, out: 0.09, hold: 0, lead: 0, letters: 'وُ' },
};
export const VISEME_IDS = Object.keys(VISEMES);

/** The bundled voice sample of «تجربة الكلام». */
export const SPEECH_SAMPLE = { id: 'sample_ar_1', text: 'بصراحة، ما توقعت أفوز اليوم. شكرًا لكم من قلبي', audio: 'speech/sample_ar_1.mp3', visemes: 'speech/sample_ar_1.visemes.json' };

// ------------------------------------------------------------------------------------------------ functions
const BY_ID = Object.fromEntries(Object.entries(OPTIONS).map(([slot, list]) => [slot, Object.fromEntries(list.map((o) => [o.id, o]))]));
const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));
export const SLOT_IDS = SLOTS.map((s) => s.id);
export const option = (slot, id) => BY_ID[slot]?.[id] || null;
export const preset = (id) => PRESET_BY_ID[id] || null;

function fits(needs, c) {
  if (!needs) return true;
  for (const k of ['long', 'cloak', 'jacket']) if (needs[k] != null && c[k] != null && needs[k] !== !!c[k]) return false;
  if (needs.neighbour && c.neighbour === false) return false;
  return true;
}
/** Can this person use this option? `c` = { long, cloak, jacket, neighbour } — a key left out is not checked. */
export function allowed(slot, id, c = {}) { const o = option(slot, id); return !!o && fits(o.needs, c); }

/**
 * Validate a record's `movement` (any JSON) → `{ movement, warnings }`. Never an error: a bad movement must not cost
 * somebody their avatar. `movement` is `null` when nothing usable is left; otherwise `{ version, preset?, <slot>: id … }`
 * holding only known slots with known ids. `warnings` = [{ code, slot?, value? }].
 */
export function validateMovement(input) {
  const warnings = [];
  if (input == null) return { movement: null, warnings };
  if (typeof input !== 'object' || Array.isArray(input)) return { movement: null, warnings: [{ code: 'movement-type' }] };
  if (input.version !== MOVEMENT_VERSION) return { movement: null, warnings: [{ code: 'movement-version', value: typeof input.version === 'number' ? input.version : null }] };
  const out = { version: MOVEMENT_VERSION };
  if (input.preset != null) {
    if (typeof input.preset === 'string' && PRESET_BY_ID[input.preset]) out.preset = input.preset;
    else warnings.push({ code: 'movement-unknown-preset' });
  }
  for (const slot of SLOT_IDS) {
    const v = input[slot];
    if (v == null) continue;
    if (typeof v === 'string' && BY_ID[slot][v]) out[slot] = v;
    else warnings.push({ code: 'movement-unknown-id', slot });
  }
  const extra = Object.keys(input).filter((k) => k !== 'version' && k !== 'preset' && !SLOT_IDS.includes(k));
  if (extra.length) warnings.push({ code: 'movement-unknown-field', value: extra.length });
  return { movement: Object.keys(out).length > 1 ? out : null, warnings };
}

/** A preset as a movement profile. */
export function fromPreset(id) { const p = PRESET_BY_ID[id]; return p ? { version: MOVEMENT_VERSION, preset: id, ...p.slots } : null; }

/** Does the profile still equal its preset in every slot? (the editor shows «معدّل» when it does not) */
export function matchesPreset(movement) {
  const p = movement && PRESET_BY_ID[movement.preset];
  return !!p && SLOT_IDS.every((s) => movement[s] === p.slots[s]);
}

/**
 * What the person will actually do: every chosen slot resolved against the person (`c` as in `allowed`).
 * → `{ <slot>: { id, chosen, option, why } }` — `id` null = the show picks; `why`: 'chosen' | 'fallback' | 'auto' |
 *   'follows' (the rise that the chosen reaction forces: an excited reaction is already leaning forward).
 * `fill` (the editor's preview) puts PREVIEW_DEFAULTS where nothing was chosen.
 */
export function resolveMovement(movement, c = {}, { fill = false } = {}) {
  const out = {};
  for (const slot of SLOT_IDS) {
    const chosen = movement?.[slot] && BY_ID[slot][movement[slot]] ? movement[slot] : null;
    let id = null, why = 'auto';
    if (chosen) {
      if (allowed(slot, chosen, c)) { id = chosen; why = 'chosen'; }
      else { id = (BY_ID[slot][chosen].fallback || []).find((f) => allowed(slot, f, c)) || null; why = id ? 'fallback' : 'auto'; }
    }
    if (!id && fill) { const d = PREVIEW_DEFAULTS[slot]; id = allowed(slot, d, c) ? d : (BY_ID[slot][d].fallback || []).find((f) => allowed(slot, f, c)) || OPTIONS[slot].find((o) => fits(o.needs, c))?.id || d; }
    out[slot] = { id, chosen, option: id ? BY_ID[slot][id] : null, why };
  }
  // a reaction that ends leaning over the feet (`ends: 'fwd'`) can only continue with the quick rise
  if (out.hearName.option?.ends === 'fwd' && out.rise.id && out.rise.id !== 'rise_quick' && allowed('rise', 'rise_quick', c)) {
    out.rise = { id: 'rise_quick', chosen: out.rise.chosen, option: BY_ID.rise.rise_quick, why: 'follows' };
  }
  return out;
}

/** Every clip name the catalog refers to (the web pack builder and the tests use it). */
export function catalogClips() {
  const s = new Set();
  const side = (n) => [n, `${n}_l`, `${n}_r`];
  for (const o of OPTIONS.walk) for (const k of ['clip', 'robe', 'start', 'stop']) { s.add(o[k]); if (k === 'stop') s.add(`${o[k]}_r`); }
  for (const o of OPTIONS.sit) s.add(o.clip);
  for (const o of [...OPTIONS.clapSeated, ...OPTIONS.clapStanding]) s.add(o.clip);
  for (const o of OPTIONS.hearName) side(`seat43_${o.seated}`).forEach((n) => s.add(n));
  for (const o of OPTIONS.greet) side(`greet43_${o.greet}`).forEach((n) => s.add(n));
  for (const o of OPTIONS.trophy) { s.add(`cup_ack_${o.ack}_m`); s.add(`cup_ack_${o.ack}_g`); }
  for (const o of OPTIONS.speech) o.gestures.forEach((n) => s.add(n));
  return [...s];
}

/** The whole catalog as plain JSON (what `motion.json` holds). */
export function motionCatalogJson() {
  return { format: 'awards-motion', movementVersion: MOVEMENT_VERSION, catalogVersion: MOTION_CATALOG_VERSION, slots: SLOTS, options: OPTIONS, presets: PRESETS, previewDefaults: PREVIEW_DEFAULTS, mouthShapes: MOUTH_SHAPES, visemes: VISEMES, speechSample: SPEECH_SAMPLE };
}
