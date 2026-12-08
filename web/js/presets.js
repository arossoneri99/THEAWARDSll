// Ready-made choices for the studio: face styles, whole faces and outfit looks.
// Everything here only fills ordinary appearance fields (face morphs, colours, headwear), so every result is a
// normal appearance that the validator and the show application already accept.

/** Words for the two ends of each face slider: [less, more]. */
export const MORPH_ENDS = {
  head_width: [{ ar: 'أضيق', en: 'Narrower' }, { ar: 'أعرض', en: 'Wider' }],
  face_length: [{ ar: 'أقصر', en: 'Shorter' }, { ar: 'أطول', en: 'Longer' }],
  head_depth: [{ ar: 'أقل عمقاً', en: 'Shallower' }, { ar: 'أعمق', en: 'Deeper' }],
  face_fullness: [{ ar: 'أنحف', en: 'Leaner' }, { ar: 'أملأ', en: 'Fuller' }],
  face_age: [{ ar: 'أصغر سناً', en: 'Younger' }, { ar: 'أنضج', en: 'Older' }],
  forehead_height: [{ ar: 'جبهة أقصر', en: 'Lower' }, { ar: 'جبهة أعلى', en: 'Higher' }],
  jaw_width: [{ ar: 'أضيق', en: 'Narrower' }, { ar: 'أعرض', en: 'Wider' }],
  jaw_angle: [{ ar: 'أنعم', en: 'Softer' }, { ar: 'أحدّ', en: 'Sharper' }],
  chin_length: [{ ar: 'أقصر', en: 'Shorter' }, { ar: 'أطول', en: 'Longer' }],
  chin_forward: [{ ar: 'للداخل', en: 'Back' }, { ar: 'للأمام', en: 'Forward' }],
  chin_pointed: [{ ar: 'عادي', en: 'Rounded' }, { ar: 'مدبب', en: 'Pointed' }],
  cheek_fullness: [{ ar: 'غائر', en: 'Hollow' }, { ar: 'ممتلئ', en: 'Full' }],
  cheekbones: [{ ar: 'منخفضة', en: 'Soft' }, { ar: 'بارزة', en: 'Prominent' }],
  brow_height: [{ ar: 'أخفض', en: 'Lower' }, { ar: 'أعلى', en: 'Higher' }],
  brow_tilt: [{ ar: 'للأسفل', en: 'Down' }, { ar: 'للأعلى', en: 'Up' }],
  brow_depth: [{ ar: 'أقل بروزاً', en: 'Flatter' }, { ar: 'أكثر بروزاً', en: 'Heavier' }],
  eye_size: [{ ar: 'أصغر', en: 'Smaller' }, { ar: 'أكبر', en: 'Bigger' }],
  eye_spacing: [{ ar: 'متقاربتان', en: 'Closer' }, { ar: 'متباعدتان', en: 'Further apart' }],
  eye_height: [{ ar: 'أخفض', en: 'Lower' }, { ar: 'أعلى', en: 'Higher' }],
  eye_tilt: [{ ar: 'للأسفل', en: 'Down' }, { ar: 'للأعلى', en: 'Up' }],
  eye_openness: [{ ar: 'أضيق', en: 'Narrower' }, { ar: 'أوسع', en: 'More open' }],
  eye_inner_corner: [{ ar: 'أقل', en: 'Less' }, { ar: 'أكثر', en: 'More' }],
  eye_depth: [{ ar: 'بارزة', en: 'Prominent' }, { ar: 'غائرة', en: 'Deep-set' }],
  eye_bags: [{ ar: 'أنعم', en: 'Smoother' }, { ar: 'أوضح', en: 'Heavier' }],
  nose_width: [{ ar: 'أنحف', en: 'Narrower' }, { ar: 'أعرض', en: 'Wider' }],
  nose_length: [{ ar: 'أقصر', en: 'Shorter' }, { ar: 'أطول', en: 'Longer' }],
  nose_projection: [{ ar: 'مسطّح', en: 'Flatter' }, { ar: 'بارز', en: 'Prominent' }],
  nose_bridge: [{ ar: 'منخفضة', en: 'Lower' }, { ar: 'مرتفعة', en: 'Higher' }],
  nose_tip: [{ ar: 'للأسفل', en: 'Down' }, { ar: 'للأعلى', en: 'Up' }],
  nostril_width: [{ ar: 'أضيق', en: 'Narrower' }, { ar: 'أعرض', en: 'Wider' }],
  mouth_width: [{ ar: 'أصغر', en: 'Smaller' }, { ar: 'أعرض', en: 'Wider' }],
  mouth_height: [{ ar: 'أخفض', en: 'Lower' }, { ar: 'أعلى', en: 'Higher' }],
  lip_upper: [{ ar: 'أنحف', en: 'Thinner' }, { ar: 'أملأ', en: 'Fuller' }],
  lip_lower: [{ ar: 'أنحف', en: 'Thinner' }, { ar: 'أملأ', en: 'Fuller' }],
  lip_height: [{ ar: 'أرقّ', en: 'Thinner' }, { ar: 'أسمك', en: 'Thicker' }],
  mouth_corners: [{ ar: 'للأسفل', en: 'Down' }, { ar: 'للأعلى', en: 'Up' }],
  cupids_bow: [{ ar: 'أنعم', en: 'Softer' }, { ar: 'أوضح', en: 'Defined' }],
  ear_size: [{ ar: 'أصغر', en: 'Smaller' }, { ar: 'أكبر', en: 'Bigger' }],
  ear_angle: [{ ar: 'ملتصقة', en: 'Flatter' }, { ar: 'بارزة', en: 'Sticking out' }],
};

/** The six 0…1 face-shape morphs: one is picked, with a strength. */
export const SHAPES = ['face_oval', 'face_round', 'face_square', 'face_rectangular', 'face_heart', 'face_diamond'];
export const SHAPE_STRENGTH = 0.75;

/**
 * Styles per feature. Picking one sets the listed morphs of that feature and puts the feature's other morphs back to
 * neutral. `crop` is the region of the head the picture shows.
 */
export const FEATURES = [
  { id: 'shape', crop: 'face', styles: [
    { id: 'natural', label: { ar: 'طبيعي', en: 'Natural' }, v: {} },
    { id: 'oval', label: { ar: 'بيضاوي', en: 'Oval' }, v: { face_oval: SHAPE_STRENGTH } },
    { id: 'round', label: { ar: 'دائري', en: 'Round' }, v: { face_round: SHAPE_STRENGTH } },
    { id: 'square', label: { ar: 'مربع', en: 'Square' }, v: { face_square: SHAPE_STRENGTH } },
    { id: 'long', label: { ar: 'طويل', en: 'Long' }, v: { face_rectangular: SHAPE_STRENGTH } },
    { id: 'heart', label: { ar: 'قلبي', en: 'Heart' }, v: { face_heart: SHAPE_STRENGTH } },
    { id: 'diamond', label: { ar: 'ماسي', en: 'Diamond' }, v: { face_diamond: SHAPE_STRENGTH } },
  ] },
  { id: 'eyes', crop: 'eyes', styles: [
    { id: 'natural', label: { ar: 'طبيعية', en: 'Natural' }, v: {} },
    { id: 'big', label: { ar: 'واسعة', en: 'Big' }, v: { eye_size: 0.75, eye_openness: 0.35 } },
    { id: 'small', label: { ar: 'صغيرة', en: 'Small' }, v: { eye_size: -0.6, eye_openness: -0.25 } },
    { id: 'almond', label: { ar: 'لوزية', en: 'Almond' }, v: { eye_tilt: 0.6, eye_openness: -0.35, eye_inner_corner: 0.3 } },
    { id: 'droopy', label: { ar: 'ناعسة', en: 'Downturned' }, v: { eye_tilt: -0.65, eye_openness: -0.15 } },
    { id: 'wide', label: { ar: 'متباعدة', en: 'Wide-set' }, v: { eye_spacing: 0.7 } },
    { id: 'close', label: { ar: 'متقاربة', en: 'Close-set' }, v: { eye_spacing: -0.65 } },
    { id: 'deep', label: { ar: 'غائرة', en: 'Deep-set' }, v: { eye_depth: 0.75, eye_bags: 0.3 } },
  ] },
  { id: 'brows', crop: 'eyes', styles: [
    { id: 'natural', label: { ar: 'طبيعي', en: 'Natural' }, v: {} },
    { id: 'high', label: { ar: 'مرتفع', en: 'High' }, v: { brow_height: 0.7 } },
    { id: 'low', label: { ar: 'منخفض', en: 'Low' }, v: { brow_height: -0.6, brow_depth: 0.3 } },
    { id: 'raised', label: { ar: 'مرفوع الطرف', en: 'Lifted' }, v: { brow_tilt: 0.7 } },
    { id: 'stern', label: { ar: 'حازم', en: 'Stern' }, v: { brow_tilt: -0.6, brow_height: -0.3, brow_depth: 0.5 } },
    { id: 'soft', label: { ar: 'ناعم', en: 'Soft' }, v: { brow_depth: -0.6, brow_height: 0.2 } },
  ] },
  { id: 'nose', crop: 'nose', styles: [
    { id: 'natural', label: { ar: 'طبيعي', en: 'Natural' }, v: {} },
    { id: 'small', label: { ar: 'صغير', en: 'Small' }, v: { nose_width: -0.5, nose_length: -0.5, nose_projection: -0.3, nostril_width: -0.4 } },
    { id: 'wide', label: { ar: 'عريض', en: 'Wide' }, v: { nose_width: 0.7, nostril_width: 0.6 } },
    { id: 'long', label: { ar: 'طويل', en: 'Long' }, v: { nose_length: 0.7, nose_tip: -0.3 } },
    { id: 'aquiline', label: { ar: 'أقنى', en: 'Aquiline' }, v: { nose_bridge: 0.8, nose_projection: 0.5, nose_tip: -0.4 } },
    { id: 'button', label: { ar: 'مرفوع', en: 'Button' }, v: { nose_tip: 0.7, nose_length: -0.4 } },
    { id: 'flat', label: { ar: 'مسطّح', en: 'Flat' }, v: { nose_projection: -0.7, nose_bridge: -0.6, nose_width: 0.3 } },
  ] },
  { id: 'mouth', crop: 'mouth', styles: [
    { id: 'natural', label: { ar: 'طبيعي', en: 'Natural' }, v: {} },
    { id: 'full', label: { ar: 'شفاه ممتلئة', en: 'Full lips' }, v: { lip_upper: 0.7, lip_lower: 0.7, lip_height: 0.4 } },
    { id: 'thin', label: { ar: 'شفاه رفيعة', en: 'Thin lips' }, v: { lip_upper: -0.6, lip_lower: -0.6, lip_height: -0.4 } },
    { id: 'wide', label: { ar: 'فم عريض', en: 'Wide' }, v: { mouth_width: 0.7 } },
    { id: 'small', label: { ar: 'فم صغير', en: 'Small' }, v: { mouth_width: -0.6, lip_height: 0.1 } },
    { id: 'smiling', label: { ar: 'مبتسم', en: 'Smiling' }, v: { mouth_corners: 0.7 } },
    { id: 'defined', label: { ar: 'محدّد', en: 'Defined' }, v: { cupids_bow: 0.8, lip_upper: 0.3 } },
  ] },
  { id: 'jaw', crop: 'jaw', styles: [
    { id: 'natural', label: { ar: 'طبيعي', en: 'Natural' }, v: {} },
    { id: 'strong', label: { ar: 'فك قوي', en: 'Strong' }, v: { jaw_width: 0.7, jaw_angle: 0.6, chin_forward: 0.2 } },
    { id: 'soft', label: { ar: 'فك ناعم', en: 'Soft' }, v: { jaw_width: -0.5, jaw_angle: -0.6 } },
    { id: 'pointed', label: { ar: 'ذقن مدبب', en: 'Pointed' }, v: { chin_pointed: 0.8, jaw_width: -0.3 } },
    { id: 'prominent', label: { ar: 'ذقن بارز', en: 'Prominent' }, v: { chin_forward: 0.7, chin_length: 0.3 } },
    { id: 'long', label: { ar: 'ذقن طويل', en: 'Long chin' }, v: { chin_length: 0.7 } },
    { id: 'short', label: { ar: 'ذقن قصير', en: 'Short chin' }, v: { chin_length: -0.6, chin_forward: -0.3 } },
  ] },
  { id: 'cheeks', crop: 'face', styles: [
    { id: 'natural', label: { ar: 'طبيعي', en: 'Natural' }, v: {} },
    { id: 'full', label: { ar: 'ممتلئة', en: 'Full' }, v: { cheek_fullness: 0.75 } },
    { id: 'hollow', label: { ar: 'غائرة', en: 'Hollow' }, v: { cheek_fullness: -0.7, cheekbones: 0.3 } },
    { id: 'high', label: { ar: 'عظام بارزة', en: 'High cheekbones' }, v: { cheekbones: 0.8 } },
    { id: 'soft', label: { ar: 'ناعمة', en: 'Soft' }, v: { cheekbones: -0.6, cheek_fullness: 0.2 } },
  ] },
  { id: 'ears', crop: 'face', styles: [
    { id: 'natural', label: { ar: 'طبيعية', en: 'Natural' }, v: {} },
    { id: 'small', label: { ar: 'صغيرة', en: 'Small' }, v: { ear_size: -0.6 } },
    { id: 'large', label: { ar: 'كبيرة', en: 'Large' }, v: { ear_size: 0.7 } },
    { id: 'out', label: { ar: 'بارزة', en: 'Sticking out' }, v: { ear_angle: 0.8 } },
    { id: 'flat', label: { ar: 'ملتصقة', en: 'Flat' }, v: { ear_angle: -0.7 } },
  ] },
];

/** Whole faces: one style per feature, plus a few extra touches. */
export const FACES = [
  { id: 'classic', label: { ar: 'كلاسيكي', en: 'Classic' }, pick: {} },
  { id: 'sharp', label: { ar: 'حادّ', en: 'Sharp' }, pick: { shape: 'diamond', jaw: 'strong', cheeks: 'high', eyes: 'almond', nose: 'aquiline' } },
  { id: 'soft', label: { ar: 'ناعم', en: 'Soft' }, pick: { shape: 'round', cheeks: 'full', eyes: 'big', nose: 'button', mouth: 'full', jaw: 'soft' } },
  { id: 'bold', label: { ar: 'قوي', en: 'Bold' }, pick: { shape: 'square', jaw: 'strong', brows: 'stern', nose: 'wide', mouth: 'thin' } },
  { id: 'elegant', label: { ar: 'أنيق', en: 'Elegant' }, pick: { shape: 'oval', eyes: 'almond', cheeks: 'high', nose: 'small', mouth: 'defined', jaw: 'pointed' } },
  { id: 'youthful', label: { ar: 'شبابي', en: 'Youthful' }, pick: { shape: 'heart', eyes: 'big', nose: 'small', mouth: 'full', cheeks: 'full' }, extra: { face_age: -0.6 } },
  { id: 'mature', label: { ar: 'ناضج', en: 'Mature' }, pick: { shape: 'long', eyes: 'deep', brows: 'low', nose: 'long', cheeks: 'hollow' }, extra: { face_age: 0.7 } },
  { id: 'friendly', label: { ar: 'بشوش', en: 'Friendly' }, pick: { shape: 'round', mouth: 'smiling', brows: 'raised', cheeks: 'full', eyes: 'droopy' } },
];

/** The face values a whole-face preset gives (every face morph, neutral where the preset says nothing). */
export function faceValues(face, faceMorphs) {
  const out = Object.fromEntries(faceMorphs.map((m) => [m.id, m.default]));
  for (const [fid, sid] of Object.entries(face.pick)) Object.assign(out, FEATURES.find((f) => f.id === fid).styles.find((s) => s.id === sid).v);
  Object.assign(out, face.extra || {});
  return out;
}

// ------------------------------------------------------------------------------------------------- outfits
/** Extra colours offered on slots that take any colour (on top of the catalog palette). */
export const EXTRA_COLORS = [
  '#0f1c3f', '#1f3a7a', '#3b5f9a', '#6d8fb8', '#0f4c4a', '#2e6b5e', '#556b2f', '#7a8450',
  '#5c1a1b', '#8b1e2d', '#b0414e', '#c97b84', '#e8c4c4', '#6b3e75', '#9c7bb0', '#d9a441',
  '#b87333', '#8a5a3c', '#c2a27c', '#e3d5b8', '#ffffff', '#9aa0a6', '#5f6368', '#000000',
];

const L = (ar, en) => ({ ar, en });
const SUIT_LOOKS = [
  { id: 'black', label: L('أسود كلاسيكي', 'Classic black'), colors: { main: '#131315', shirt: '#f2f0ea', tie: '#1d1d22' } },
  { id: 'navy_gold', label: L('كحلي وذهبي', 'Navy & gold'), colors: { main: '#1a2230', shirt: '#f2f0ea', tie: '#c7a56a' } },
  { id: 'charcoal_wine', label: L('فحمي ونبيذي', 'Charcoal & wine'), colors: { main: '#25252b', shirt: '#f2f0ea', tie: '#5a2230' } },
  { id: 'emerald', label: L('زمرّدي', 'Emerald'), colors: { main: '#2f4a3a', shirt: '#f2f0ea', tie: '#c7a56a' } },
  { id: 'royal', label: L('أزرق ملكي', 'Royal blue'), colors: { main: '#1f3a7a', shirt: '#f7f5f0', tie: '#1d1d22' } },
  { id: 'plum', label: L('برقوقي', 'Plum'), colors: { main: '#4a2f4a', shirt: '#dfe6ee', tie: '#3c3c44' } },
  { id: 'brown', label: L('بنّي دافئ', 'Warm brown'), colors: { main: '#2b2420', shirt: '#e9dfd6', tie: '#6a4a2a' } },
  { id: 'all_black', label: L('أسود بالكامل', 'All black'), colors: { main: '#131315', shirt: '#17171b', tie: '#131315' } },
  { id: 'grey', label: L('رمادي فاتح', 'Light grey'), colors: { main: '#5f6368', shirt: '#f7f5f0', tie: '#22304a' } },
  { id: 'teal', label: L('أزرق مخضرّ', 'Teal'), colors: { main: '#22304a', shirt: '#dfe6ee', tie: '#2a4a55' } },
];
const THOBE_HW = {
  ghutra: { id: 'ghutra', colors: { main: '#f4f2ec' } },
  red: { id: 'shemagh', colors: { main: '#b3262e' } },
  black: { id: 'shemagh', colors: { main: '#1b1b1d' } },
  wine: { id: 'shemagh', colors: { main: '#6a2434' } },
};
const SCARF = ['hijab', 'shayla'];

/**
 * Outfit looks. `colors` fills the outfit's colour slots; `headwear` (men's thobe) is put on as part of the look;
 * `scarf` recolours a hijab or shayla the character already wears.
 */
export const LOOKS = {
  suit_notch: SUIT_LOOKS,
  suit_peak: SUIT_LOOKS,
  tux_peak: [
    { id: 'black', label: L('أسود كلاسيكي', 'Classic black'), colors: { main: '#141417', shirt: '#f7f5f0' } },
    { id: 'white', label: L('سترة عاجية', 'Ivory jacket'), colors: { main: '#f1eee6', shirt: '#f7f5f0' } },
    { id: 'midnight', label: L('كحلي ليلي', 'Midnight'), colors: { main: '#1a2230', shirt: '#f7f5f0' } },
    { id: 'wine', label: L('نبيذي', 'Wine'), colors: { main: '#5a2230', shirt: '#f7f5f0' } },
    { id: 'emerald', label: L('زمرّدي', 'Emerald'), colors: { main: '#2f4a3a', shirt: '#f7f5f0' } },
    { id: 'royal', label: L('أزرق ملكي', 'Royal blue'), colors: { main: '#1f3a7a', shirt: '#f7f5f0' } },
    { id: 'plum', label: L('بنفسجي', 'Purple'), colors: { main: '#4a2f4a', shirt: '#f2f0ea' } },
    { id: 'all_black', label: L('أسود بالكامل', 'All black'), colors: { main: '#131315', shirt: '#17171b' } },
  ],
  blazer: [
    { id: 'navy', label: L('كحلي', 'Navy'), colors: { main: '#1a2230', trousers: '#8f8a80', shirt: '#f2f0ea' } },
    { id: 'charcoal', label: L('فحمي', 'Charcoal'), colors: { main: '#25252b', trousers: '#17171b', shirt: '#f2f0ea' } },
    { id: 'camel', label: L('جملي', 'Camel'), colors: { main: '#8a5a3c', trousers: '#1c1c20', shirt: '#f7f5f0' } },
    { id: 'olive', label: L('زيتي', 'Olive'), colors: { main: '#2f4a3a', trousers: '#c2a27c', shirt: '#f2f0ea' } },
    { id: 'wine', label: L('نبيذي', 'Wine'), colors: { main: '#5a2230', trousers: '#131315', shirt: '#17171b' } },
    { id: 'grey', label: L('رمادي', 'Grey'), colors: { main: '#8f8a80', trousers: '#1a2230', shirt: '#dfe6ee' } },
    { id: 'sky', label: L('أزرق سماوي', 'Sky blue'), colors: { main: '#3b5f9a', trousers: '#e3d5b8', shirt: '#f7f5f0' } },
    { id: 'black', label: L('أسود', 'Black'), colors: { main: '#131315', trousers: '#131315', shirt: '#f7f5f0' } },
  ],
  thobe: [
    { id: 'white_ghutra', label: L('أبيض وغترة', 'White & ghutra'), colors: { main: '#f1eee6' }, headwear: THOBE_HW.ghutra },
    { id: 'white_shemagh', label: L('أبيض وشماغ', 'White & shemagh'), colors: { main: '#f4f2ec' }, headwear: THOBE_HW.red },
    { id: 'cream', label: L('سكري', 'Cream'), colors: { main: '#e9e2d0' }, headwear: THOBE_HW.red },
    { id: 'grey', label: L('رمادي شتوي', 'Winter grey'), colors: { main: '#bfc3c7' }, headwear: THOBE_HW.black },
    { id: 'navy', label: L('كحلي شتوي', 'Winter navy'), colors: { main: '#2f3a4a' }, headwear: THOBE_HW.red },
    { id: 'brown', label: L('بنّي', 'Brown'), colors: { main: '#4a3b2e' }, headwear: THOBE_HW.ghutra },
    { id: 'charcoal', label: L('فحمي', 'Charcoal'), colors: { main: '#3d3f46' }, headwear: THOBE_HW.wine },
    { id: 'black', label: L('أسود', 'Black'), colors: { main: '#17161a' }, headwear: THOBE_HW.ghutra },
  ],
  thobe_bisht: [
    { id: 'black_gold', label: L('بشت أسود وزري ذهبي', 'Black & gold'), colors: { main: '#f1eee6', bisht: '#17161a', trim: '#c7a56a' }, headwear: THOBE_HW.ghutra },
    { id: 'brown_gold', label: L('بشت بنّي', 'Brown bisht'), colors: { main: '#f1eee6', bisht: '#3b2a1e', trim: '#dcbb78' }, headwear: THOBE_HW.red },
    { id: 'camel', label: L('بشت جملي', 'Camel bisht'), colors: { main: '#f4f2ec', bisht: '#6b5236', trim: '#dcbb78' }, headwear: THOBE_HW.ghutra },
    { id: 'grey_silver', label: L('رمادي وزري فضي', 'Grey & silver'), colors: { main: '#f1eee6', bisht: '#4a4a50', trim: '#c9ccd2' }, headwear: THOBE_HW.ghutra },
    { id: 'cream', label: L('بشت سكري', 'Cream bisht'), colors: { main: '#f1eee6', bisht: '#e9e2d0', trim: '#c7a56a' }, headwear: THOBE_HW.red },
    { id: 'navy', label: L('بشت كحلي', 'Navy bisht'), colors: { main: '#f4f2ec', bisht: '#1a2230', trim: '#c7a56a' }, headwear: THOBE_HW.ghutra },
    { id: 'night', label: L('ثوب كحلي وبشت أسود', 'Night'), colors: { main: '#2f3a4a', bisht: '#17161a', trim: '#c7a56a' }, headwear: THOBE_HW.black },
    { id: 'rose_gold', label: L('زري وردي', 'Rose-gold trim'), colors: { main: '#f1eee6', bisht: '#17161a', trim: '#c9977a' }, headwear: THOBE_HW.wine },
  ],
  gown: [
    { id: 'navy_gold', label: L('كحلي وذهبي', 'Navy & gold'), colors: { main: '#18233a', sash: '#c7a56a' }, scarf: '#18233a' },
    { id: 'wine', label: L('نبيذي', 'Wine'), colors: { main: '#5a2230', sash: '#c7a56a' }, scarf: '#d9bfb4' },
    { id: 'emerald', label: L('زمرّدي', 'Emerald'), colors: { main: '#243a2e', sash: '#c7a56a' }, scarf: '#e9e2d0' },
    { id: 'black', label: L('أسود', 'Black'), colors: { main: '#131315', sash: '#c7a56a' }, scarf: '#131315' },
    { id: 'ivory', label: L('عاجي', 'Ivory'), colors: { main: '#f1eee6', sash: '#c7a56a' }, scarf: '#cdb894' },
    { id: 'red', label: L('أحمر', 'Red'), colors: { main: '#8b1e2d', sash: '#1d1d22' }, scarf: '#131315' },
    { id: 'rose', label: L('وردي', 'Rose'), colors: { main: '#c97b84', sash: '#f1eee6' }, scarf: '#e8c4c4' },
    { id: 'lilac', label: L('ليلكي', 'Lilac'), colors: { main: '#9c7bb0', sash: '#c7a56a' }, scarf: '#4a2f4a' },
    { id: 'teal', label: L('فيروزي داكن', 'Deep teal'), colors: { main: '#2a4a55', sash: '#c7a56a' }, scarf: '#e9e2d0' },
    { id: 'royal', label: L('أزرق ملكي', 'Royal blue'), colors: { main: '#1f3a7a', sash: '#c9ccd2' }, scarf: '#8f8a80' },
  ],
  abaya: [
    { id: 'black_gold', label: L('أسود وذهبي', 'Black & gold'), colors: { main: '#131315', trim: '#c7a56a' }, scarf: '#131315' },
    { id: 'black_silver', label: L('أسود وفضي', 'Black & silver'), colors: { main: '#131315', trim: '#c9ccd2' }, scarf: '#131315' },
    { id: 'black_rose', label: L('أسود ووردي', 'Black & rose'), colors: { main: '#1c1c20', trim: '#c9977a' }, scarf: '#d9bfb4' },
    { id: 'navy', label: L('كحلي', 'Navy'), colors: { main: '#1a2230', trim: '#c9ccd2' }, scarf: '#1a2230' },
    { id: 'plum', label: L('برقوقي', 'Plum'), colors: { main: '#4a2f4a', trim: '#7b5a80' }, scarf: '#4a2f4a' },
    { id: 'teal', label: L('أزرق بحري', 'Sea blue'), colors: { main: '#22304a', trim: '#3f7a88' }, scarf: '#2a4a55' },
    { id: 'brown', label: L('بنّي', 'Brown'), colors: { main: '#2b2420', trim: '#dcbb78' }, scarf: '#cdb894' },
    { id: 'beige', label: L('بيج', 'Beige'), colors: { main: '#c2a27c', trim: '#c7a56a' }, scarf: '#e9e2d0' },
    { id: 'grey', label: L('رمادي', 'Grey'), colors: { main: '#5f6368', trim: '#c9ccd2' }, scarf: '#8f8a80' },
    { id: 'green', label: L('أخضر', 'Green'), colors: { main: '#2f4a3a', trim: '#c7a56a' }, scarf: '#e9e2d0' },
  ],
  blazer_f_shawl: [
    { id: 'black', label: L('أسود كلاسيكي', 'Classic black'), colors: { main: '#131315', top: '#ece8df', lapel: '#131315' }, scarf: '#131315' },
    { id: 'ivory', label: L('عاجي', 'Ivory'), colors: { main: '#f1eee6', top: '#17171b', lapel: '#131315' }, scarf: '#131315' },
    { id: 'navy', label: L('كحلي', 'Navy'), colors: { main: '#1a2230', top: '#f7f5f0', lapel: '#1a2230' }, scarf: '#d9bfb4' },
    { id: 'wine', label: L('نبيذي', 'Wine'), colors: { main: '#5a2230', top: '#d9bfb4', lapel: '#131315' }, scarf: '#d9bfb4' },
    { id: 'teal', label: L('فيروزي', 'Teal'), colors: { main: '#2a4a55', top: '#f2f0ea', lapel: '#2a4a55' }, scarf: '#e9e2d0' },
    { id: 'beige', label: L('بيج', 'Beige'), colors: { main: '#d5d0c4', top: '#f7f5f0', lapel: '#d8d2c6' }, scarf: '#cdb894' },
    { id: 'blush', label: L('وردي فاتح', 'Blush'), colors: { main: '#e8c4c4', top: '#f7f5f0', lapel: '#e8c4c4' }, scarf: '#f1eee6' },
    { id: 'emerald', label: L('زمرّدي', 'Emerald'), colors: { main: '#2f4a3a', top: '#ece8df', lapel: '#131315' }, scarf: '#131315' },
    { id: 'royal', label: L('أزرق ملكي', 'Royal blue'), colors: { main: '#1f3a7a', top: '#f7f5f0', lapel: '#131315' }, scarf: '#e9e2d0' },
  ],
};

// ---- game costumes (v4.4 kit): the same looks for the men's and the women's cut. `hat` ids end in _{b} (m / f).
const COSTUME_LOOKS = {
  knight: [
    { id: 'red', label: L('أحمر وفضي', 'Red & steel'), colors: { main: '#8c2a2a', metal: '#b9bcc2', belt: '#3b2a1f' } },
    { id: 'blue', label: L('أزرق ملكي', 'Royal blue'), colors: { main: '#1f3a7a', metal: '#b9bcc2', belt: '#17161a' }, hat: { id: 'crown_{b}', colors: { metal: '#dcbb78', gem: '#8b1e2d' } } },
    { id: 'green', label: L('أخضر وذهبي', 'Green & gold'), colors: { main: '#2f4a3a', metal: '#c7a56a', belt: '#3b2a1f' } },
    { id: 'black', label: L('الفارس الأسود', 'Black knight'), colors: { main: '#131315', metal: '#2a2a2e', belt: '#17161a' } },
    { id: 'white', label: L('أبيض وذهبي', 'White & gold'), colors: { main: '#f1eee6', metal: '#c7a56a', belt: '#6a4a2a' }, hat: { id: 'crown_{b}', colors: { metal: '#dcbb78', gem: '#1f3a7a' } } },
    { id: 'purple', label: L('بنفسجي ملكي', 'Royal purple'), colors: { main: '#4a2f4a', metal: '#c7a56a', belt: '#17161a' }, hat: { id: 'crown_{b}', colors: { metal: '#dcbb78', gem: '#6b3e75' } } },
    { id: 'bronze', label: L('برونزي', 'Bronze'), colors: { main: '#5a2230', metal: '#a0703c', belt: '#3b2a1f' } },
  ],
  wizard: [
    { id: 'blue', label: L('أزرق وذهبي', 'Blue & gold'), colors: { main: '#1f3a7a', trim: '#c7a56a', sash: '#4a2f4a' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#1f3a7a', band: '#c7a56a' } } },
    { id: 'purple', label: L('بنفسجي', 'Purple'), colors: { main: '#4a2f4a', trim: '#c7a56a', sash: '#c7a56a' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#4a2f4a', band: '#c7a56a' } } },
    { id: 'black', label: L('أسود وفضي', 'Black & silver'), colors: { main: '#131315', trim: '#c9ccd2', sash: '#8b1e2d' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#131315', band: '#c9ccd2' } } },
    { id: 'green', label: L('أخضر', 'Green'), colors: { main: '#2f4a3a', trim: '#c7a56a', sash: '#131315' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#2f4a3a', band: '#c7a56a' } } },
    { id: 'white', label: L('أبيض', 'White'), colors: { main: '#f1eee6', trim: '#c9ccd2', sash: '#8f8a80' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#8f8a80', band: '#c9ccd2' } } },
    { id: 'wine', label: L('نبيذي', 'Wine'), colors: { main: '#5a2230', trim: '#dcbb78', sash: '#131315' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#5a2230', band: '#dcbb78' } } },
    { id: 'sky', label: L('أزرق سماوي', 'Sky'), colors: { main: '#3b5f9a', trim: '#c9ccd2', sash: '#1f3a7a' }, hat: { id: 'hat_wizard_{b}', colors: { main: '#3b5f9a', band: '#c9ccd2' } } },
  ],
  hero: [
    { id: 'classic', label: L('أزرق وأحمر', 'Blue & red'), colors: { main: '#1f3a7a', accent: '#d9a441', cape: '#8b1e2d' } },
    { id: 'red', label: L('أحمر', 'Red'), colors: { main: '#8b1e2d', accent: '#d9a441', cape: '#131315' } },
    { id: 'dark', label: L('أسود', 'Dark'), colors: { main: '#131315', accent: '#d9a441', cape: '#131315' } },
    { id: 'green', label: L('أخضر', 'Green'), colors: { main: '#2f4a3a', accent: '#b9bcc2', cape: '#4a2f4a' } },
    { id: 'white', label: L('أبيض وأزرق', 'White & blue'), colors: { main: '#f1eee6', accent: '#1f3a7a', cape: '#1f3a7a' } },
    { id: 'purple', label: L('بنفسجي', 'Purple'), colors: { main: '#4a2f4a', accent: '#d9a441', cape: '#2f4a3a' } },
    { id: 'gold', label: L('ذهبي', 'Gold'), colors: { main: '#d9a441', accent: '#131315', cape: '#8b1e2d' } },
  ],
  ninja: [
    { id: 'black', label: L('أسود', 'Black'), colors: { main: '#131315', wrap: '#25252b', sash: '#8b1e2d' } },
    { id: 'navy', label: L('كحلي', 'Navy'), colors: { main: '#1a2230', wrap: '#131315', sash: '#1f3a7a' } },
    { id: 'white', label: L('أبيض', 'White'), colors: { main: '#f1eee6', wrap: '#8f8a80', sash: '#131315' } },
    { id: 'green', label: L('أخضر', 'Green'), colors: { main: '#2f4a3a', wrap: '#25252b', sash: '#c7a56a' } },
    { id: 'red', label: L('أحمر', 'Red'), colors: { main: '#5a2230', wrap: '#131315', sash: '#c7a56a' } },
    { id: 'shadow', label: L('رمادي', 'Shadow'), colors: { main: '#25252b', wrap: '#e9e2d0', sash: '#4a2f4a' } },
  ],
  pirate: [
    { id: 'captain', label: L('القبطان', 'Captain'), colors: { main: '#5a2230', shirt: '#f2f0ea', trim: '#c7a56a', sash: '#8b1e2d' }, hat: { id: 'tricorn_{b}', colors: { main: '#131315', band: '#c7a56a' } } },
    { id: 'navy', label: L('كحلي', 'Navy'), colors: { main: '#1a2230', shirt: '#f2f0ea', trim: '#c7a56a', sash: '#c7a56a' }, hat: { id: 'tricorn_{b}', colors: { main: '#1a2230', band: '#c7a56a' } } },
    { id: 'black', label: L('أسود', 'Black'), colors: { main: '#131315', shirt: '#e9dfd6', trim: '#c9ccd2', sash: '#8b1e2d' }, hat: { id: 'tricorn_{b}', colors: { main: '#131315', band: '#c9ccd2' } } },
    { id: 'green', label: L('أخضر', 'Green'), colors: { main: '#2f4a3a', shirt: '#f2f0ea', trim: '#c7a56a', sash: '#131315' }, hat: { id: 'tricorn_{b}', colors: { main: '#3b2a1f', band: '#c7a56a' } } },
    { id: 'brown', label: L('بنّي', 'Brown'), colors: { main: '#3b2a1f', shirt: '#e9dfd6', trim: '#dcbb78', sash: '#1f3a7a' }, hat: { id: 'tricorn_{b}', colors: { main: '#3b2a1f', band: '#dcbb78' } } },
    { id: 'red', label: L('أحمر', 'Red'), colors: { main: '#8c2a2a', shirt: '#17171b', trim: '#c7a56a', sash: '#131315' }, hat: { id: 'tricorn_{b}', colors: { main: '#131315', band: '#c7a56a' } } },
  ],
  space: [
    { id: 'white', label: L('أبيض وأزرق', 'White & blue'), colors: { main: '#f1eee6', accent: '#1f3a7a' } },
    { id: 'orange', label: L('برتقالي', 'Orange'), colors: { main: '#d96a2a', accent: '#5f6368' } },
    { id: 'silver', label: L('فضي وأحمر', 'Silver & red'), colors: { main: '#bfc3c7', accent: '#8b1e2d' } },
    { id: 'cream', label: L('كريمي', 'Cream'), colors: { main: '#e3d5b8', accent: '#d96a2a' } },
    { id: 'navy', label: L('كحلي وذهبي', 'Navy & gold'), colors: { main: '#1f3a7a', accent: '#d9a441' } },
    { id: 'black', label: L('أسود', 'Black'), colors: { main: '#131315', accent: '#d96a2a' } },
  ],
};
for (const [kind, looks] of Object.entries(COSTUME_LOOKS)) { LOOKS[`${kind}_m`] = looks; LOOKS[`${kind}_f`] = looks; }

/** The game costumes, in the order the studio lists them. */
export const COSTUMES = Object.keys(COSTUME_LOOKS);
export const isCostume = (outfitId) => COSTUMES.some((k) => outfitId === `${k}_m` || outfitId === `${k}_f`);

const hatOf = (look, base) => (look.hat ? { id: look.hat.id.replace('{b}', base === 'F' ? 'f' : 'm'), colors: { ...look.hat.colors } } : null);

/** Apply an outfit look to an appearance (in place). `allowed` = the outfit's allowsHeadwear; base = 'M' | 'F'. */
export function applyLook(a, look, allowed, base = 'M') {
  a.clothing.outfit.colors = { ...look.colors };
  const ok = (id) => !Array.isArray(allowed) || allowed.includes('*') || allowed.includes(id);
  if (look.headwear && ok(look.headwear.id)) a.clothing.headwear = JSON.parse(JSON.stringify(look.headwear));
  const hat = hatOf(look, base);
  if (hat && ok(hat.id) && !(a.clothing.headwear && SCARF.concat(['niqab']).includes(a.clothing.headwear.id))) a.clothing.headwear = hat;
  if (look.scarf && a.clothing.headwear && SCARF.includes(a.clothing.headwear.id)) a.clothing.headwear.colors = { main: look.scarf };
}

/** Does the appearance currently wear this look? (colours of the outfit; a look's own headwear too) */
export function wearsLook(a, look) {
  const c = a.clothing.outfit.colors || {};
  return Object.entries(look.colors).every(([k, v]) => (c[k] || '').toLowerCase() === v)
    && (!look.headwear || (a.clothing.headwear?.id === look.headwear.id && (a.clothing.headwear.colors?.main || '').toLowerCase() === look.headwear.colors.main));
}

// ------------------------------------------------------------------------------------------------- «أطقم الألعاب»
/** Words at the ends of the beard controls. */
export const BEARD_ENDS = {
  beard_length: [{ ar: 'أقصر', en: 'Shorter' }, { ar: 'أطول', en: 'Longer' }],
  mustache_size: [{ ar: 'أخف', en: 'Lighter' }, { ar: 'أكثف', en: 'Fuller' }],
};

export const SET_FAMILIES = [
  { id: 'western', label: L('الغرب الأمريكي', 'Western frontier') },
  { id: 'military', label: L('عسكري حديث', 'Modern military') },
  { id: 'street', label: L('ألعاب الشارع', 'Street and gaming') },
];

/**
 * Complete game-inspired sets (original designs). outfit = the kit outfit without its _m / _f; hat = headwear without _m / _f;
 * layers = accessory ids (vest / feet / hands / neck slots), each with its colours. Any garment can be swapped for the same
 * slot of another set in the studio.
 */
export const GAME_SETS = [
  { id: 'rider', family: 'western', label: L('راكب الدروب', 'Trail rider'), outfit: 'western_rider',
    colors: { main: '#6b5a44', shirt: '#d9cdb4', denim: '#2c3e5c', leather: '#3b2a1f' }, hat: { id: 'hat_cowboy_trail', colors: { main: '#6b5a44', band: '#3b2a1f' } },
    layers: [{ id: 'neck_bandana', colors: { main: '#8c2a2a', trim: '#8c2a2a' } }, { id: 'gloves_leather', colors: { main: '#5a3a24', trim: '#5a3a24' } }, { id: 'boots_western', colors: { main: '#5a3a24', trim: '#2f2a24' } }] },
  { id: 'gunslinger', family: 'western', label: L('رامي الغرب', 'Gunslinger'), outfit: 'western_gunslinger',
    colors: { shirt: '#8c2a2a', yoke: '#2f2a24', denim: '#22304a', leather: '#5a3a24' }, hat: { id: 'hat_cowboy_flat', colors: { main: '#2f2a24', band: '#5a3a24' } },
    layers: [{ id: 'vest_western', colors: { main: '#17161a', trim: '#c9ccd2' } }, { id: 'neck_bandana', colors: { main: '#131315', trim: '#131315' } }, { id: 'boots_western', colors: { main: '#17161a', trim: '#2f2a24' } }] },
  { id: 'gambler', family: 'western', label: L('مقامر الصالون', 'Saloon gambler'), outfit: 'western_gambler',
    colors: { main: '#131315', vest: '#5a2230', shirt: '#f2f0ea', tie: '#131315' }, hat: { id: 'hat_gambler', colors: { main: '#131315', band: '#5a2230' } },
    layers: [{ id: 'boots_western', colors: { main: '#131315', trim: '#17161a' } }] },
  { id: 'field', family: 'military', label: L('زي ميداني', 'Field uniform'), outfit: 'mil_field',
    colors: { main: '#4a5236', trousers: '#5a6040', leather: '#2f2a24' }, hat: { id: 'cap_patrol', colors: { main: '#4a5236', band: '#4a5236' } },
    layers: [{ id: 'gloves_tactical', colors: { main: '#3b4030', trim: '#2f3328' } }, { id: 'boots_combat', colors: { main: '#17161a', trim: '#1d2023' } }] },
  { id: 'desert', family: 'military', label: L('دورية صحراوية', 'Desert patrol'), outfit: 'mil_desert',
    colors: { shirt: '#c2a27c', trousers: '#b89870', leather: '#8c7656' }, hat: { id: 'hat_boonie', colors: { main: '#c2a27c', band: '#8c7656' } },
    layers: [{ id: 'vest_tactical', colors: { main: '#a88b64', trim: '#8c7656' } }, { id: 'neck_scarf', colors: { main: '#d4bc94', trim: '#c2a27c' } },
      { id: 'gloves_tactical', colors: { main: '#b89870', trim: '#8c7656' } }, { id: 'boots_desert', colors: { main: '#b89870', trim: '#5a4632' } }] },
  { id: 'urban', family: 'military', label: L('تكتيكي حضري', 'Urban tactical'), outfit: 'mil_urban',
    colors: { torso: '#5f6368', main: '#2f3336', trousers: '#3b4045', leather: '#1d2023' }, hat: { id: 'cap_baseball', colors: { main: '#1d2023', band: '#1d2023' } },
    layers: [{ id: 'plate_carrier', colors: { main: '#2f3336', trim: '#1d2023' } }, { id: 'gloves_tactical', colors: { main: '#1d2023', trim: '#1d2023' } }, { id: 'boots_combat', colors: { main: '#17161a', trim: '#1d2023' } }] },
  { id: 'racing', family: 'street', label: L('جاكيت سباق', 'Racing jacket'), outfit: 'street_racing',
    colors: { main: '#8b1e2d', accent: '#f1eee6', rib: '#131315', joggers: '#131315' }, hat: { id: 'cap_baseball', colors: { main: '#131315', band: '#131315' } }, layers: [] },
  { id: 'tech', family: 'street', label: L('ستريت تقني', 'Street tech'), outfit: 'street_tech',
    colors: { main: '#2f3336', accent: '#d96a2a', joggers: '#1d2023', shoes: '#f1eee6' }, hat: { id: 'beanie', colors: { main: '#1d2023', band: '#1d2023' } },
    layers: [{ id: 'gloves_tactical', colors: { main: '#1d2023', trim: '#d96a2a' } }] },
  { id: 'action', family: 'street', label: L('بطل المدينة', 'Urban action'), outfit: 'street_action',
    colors: { jacket: '#17161a', tee: '#f1eee6', denim: '#22304a', belt: '#3b2a1f' }, hat: null,
    layers: [{ id: 'gloves_leather', colors: { main: '#17161a', trim: '#17161a' } }, { id: 'boots_combat', colors: { main: '#17161a', trim: '#1d2023' } }] },
];
const LAYER_SLOTS = ['vest', 'feet', 'hands', 'neck'];
const KEEP_HEAD = ['hijab', 'shayla', 'niqab'];
/** A scarf covers the neck: a neckerchief or neck scarf is not worn under it (it would show through the drape). */
export const coversNeck = (headwearId) => KEEP_HEAD.includes(headwearId);

/** Put a whole set on (in place): outfit, hat and layers. Face, beard, body, glasses and a niqab with its scarf stay. */
export function applySet(a, set, base, catalog) {
  const b = base === 'F' ? 'f' : 'm';
  const outfitId = `${set.outfit}_${b}`;
  const outfit = catalog.outfits.find((o) => o.id === outfitId);
  a.clothing.outfit = { id: outfitId, colors: { ...set.colors } };
  const allowed = outfit?.allowsHeadwear || [];
  const keep = a.clothing.headwear && KEEP_HEAD.includes(a.clothing.headwear.id) && allowed.includes(a.clothing.headwear.id);
  if (!keep) {
    if (set.hat && allowed.includes(`${set.hat.id}_${b}`)) a.clothing.headwear = { id: `${set.hat.id}_${b}`, colors: { ...set.hat.colors } };
    else delete a.clothing.headwear;
  }
  const slotOf = (id) => catalog.accessories.find((x) => x.id === id)?.slot;
  a.accessories = (a.accessories || []).filter((x) => !LAYER_SLOTS.includes(slotOf(x.id)));
  const scarf = coversNeck(a.clothing.headwear?.id);
  for (const l of set.layers) {
    const sl = slotOf(l.id);
    if ((outfit?.layers || []).includes(sl) && !(scarf && sl === 'neck')) a.accessories.push({ id: l.id, colors: { ...l.colors } });
  }
}

/** Is this set worn (its outfit, and exactly its layers)? */
export function wearsSet(a, set, base) {
  const b = base === 'F' ? 'f' : 'm';
  if (a.clothing.outfit.id !== `${set.outfit}_${b}`) return false;
  const scarf = coversNeck(a.clothing.headwear?.id);
  const layer = (id) => !(scarf && id.startsWith('neck_'));
  const ids = (a.accessories || []).map((x) => x.id).filter((id) => !id.startsWith('glasses_') && !id.startsWith('niqab_') && layer(id)).sort().join(',');
  return ids === set.layers.map((l) => l.id).filter(layer).sort().join(',');
}
