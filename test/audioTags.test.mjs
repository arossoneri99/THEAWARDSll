// «الأداء الصوتي»: the rules file on its own (no server). The sentences are the owner's own examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_TAGS, AUDIO_TAG_MODELS, followsAudioTags, matchTag, scanTags, toDisplay, toEleven, stripTags, unknownTags, tagLabel } from '../src/shared/audioTags.js';

const SENT = 'يا معاذ، [laughs] للحين ما فتحت الظرف؟';

test('the owner\'s example: [ضحكة] in the editor, [laughs] to ElevenLabs', () => {
  const r = toEleven('يا معاذ، [ضحكة] للحين ما فتحت الظرف؟');
  assert.equal(r.text, SENT);
  assert.deepEqual(r.used, ['laughs']);
  assert.deepEqual(r.unknown, []);
});

test('typed by hand: [laguth[ is recognised and corrected; [laughs] is used as it is', () => {
  assert.equal(toEleven('يا معاذ، [laguth[ للحين ما فتحت الظرف؟').text, SENT);
  assert.equal(toEleven(SENT).text, SENT);
  assert.equal(toDisplay('يا معاذ، [laguth[ للحين ما فتحت الظرف؟'), 'يا معاذ، [ضحكة] للحين ما فتحت الظرف؟');
  assert.equal(toDisplay(SENT), 'يا معاذ، [ضحكة] للحين ما فتحت الظرف؟');
  assert.equal(toDisplay('يا معاذ، [ضحكة] للحين ما فتحت الظرف؟', 'en'), SENT);
});

test('the three performances, in Arabic and in English, with slips', () => {
  for (const [written, id] of [
    ['ضحكة', 'laughs'], ['ضحكه', 'laughs'], ['ضحك', 'laughs'], ['Laughs', 'laughs'], ['laugh', 'laughs'], ['laughing', 'laughs'], ['lauhgs', 'laughs'], ['laguth', 'laughs'], ['ضَحْكة', 'laughs'],
    ['بهمس', 'whispers'], ['همس', 'whispers'], ['whispers', 'whispers'], ['whisper', 'whispers'], ['wisper', 'whispers'], ['whipsers', 'whispers'], ['بهمسس', 'whispers'],
    ['بهدوء', 'calm'], ['هدوء', 'calm'], ['calm', 'calm'], ['calmly', 'calm'], ['clam', 'calm'], ['بهدؤ', 'calm'],
  ]) assert.equal(matchTag(written)?.id, id, written);
  for (const no of ['', 'x', 'هم', 'applause', 'موسيقى', 'ضحكة خفيفة جداً', 'يا معاذ', 'sings', 'a'.repeat(30)]) assert.equal(matchTag(no), null, no);
  assert.deepEqual(AUDIO_TAGS.map((t) => [t.id, t.eleven, t.ar]), [['laughs', 'laughs', 'ضحكة'], ['whispers', 'whispers', 'بهمس'], ['calm', 'calm', 'بهدوء']]);
  assert.equal(tagLabel('whispers'), 'بهمس');
  assert.equal(tagLabel('whispers', 'en'), 'whispers');
});

test('whisper and calm apply to what follows; several tags in one answer', () => {
  const r = toEleven('[بهمس] لا تقول لأحد. [بهدوء] الفائز معروف من أمس [ضحكة]');
  assert.equal(r.text, '[whispers] لا تقول لأحد. [calm] الفائز معروف من أمس [laughs]');
  assert.deepEqual(r.used, ['whispers', 'calm', 'laughs']);
});

test('a tag never sticks to a word; spaces and punctuation stay tidy', () => {
  assert.equal(toEleven('يا معاذ،[ضحكة]للحين').text, 'يا معاذ، [laughs] للحين');
  assert.equal(toDisplay('يا معاذ،[laughs]للحين'), 'يا معاذ، [ضحكة] للحين');
  assert.equal(stripTags('يا معاذ، [ضحكة] للحين ما فتحت الظرف؟'), 'يا معاذ، للحين ما فتحت الظرف؟');
  assert.equal(stripTags('[بهمس] مرحبا'), 'مرحبا');
  assert.equal(stripTags('مرحبا [ضحكة].'), 'مرحبا.');
  assert.equal(stripTags('بدون أي وسم'), 'بدون أي وسم');
});

test('an unknown bracket is reported, never sent, never spoken; crooked brackets around ordinary words are left alone', () => {
  const r = toEleven('أهلاً [موسيقى] بالجميع [ضحكة]');
  assert.equal(r.text, 'أهلاً بالجميع [laughs]');
  assert.deepEqual(r.unknown, ['[موسيقى]']);
  assert.deepEqual(unknownTags('أهلاً [موسيقى] بالجميع [ضحكة]'), ['[موسيقى]']);
  assert.equal(toDisplay('أهلاً [موسيقى] بالجميع'), 'أهلاً [موسيقى] بالجميع', 'the editor does not rewrite what it does not know');
  // a stray bracket, or two that do not hold a tag: text as it was
  assert.equal(toEleven('النتيجة 3 ] 2 والباقي [ لاحقاً').text, 'النتيجة 3 ] 2 والباقي [ لاحقاً');
  assert.equal(toEleven('قال ]كلام[ ومشى').text, 'قال ]كلام[ ومشى');
  assert.equal(toEleven('قال ]laughs[ ومشى').text, 'قال [laughs] ومشى');
  assert.deepEqual(scanTags('a [ضحكة] b [x y] c').map((p) => [p.raw, p.tag?.id ?? null]), [['[ضحكة]', 'laughs'], ['[x y]', null]]);
});

test('models that follow audio tags', () => {
  assert.deepEqual(AUDIO_TAG_MODELS, ['eleven_v4', 'eleven_v3']);
  assert.ok(followsAudioTags('eleven_v3') && followsAudioTags('eleven_v4'));
  assert.ok(!followsAudioTags('eleven_multilingual_v2') && !followsAudioTags('eleven_flash_v2_5'));
});

test('text without tags, empty and odd input pass through', () => {
  assert.equal(toEleven('مرحبا بكم').text, 'مرحبا بكم');
  assert.deepEqual(toEleven(''), { text: '', used: [], unknown: [] });
  assert.deepEqual(toEleven(null), { text: '', used: [], unknown: [] });
  assert.equal(toDisplay(undefined), '');
  assert.equal(toEleven('سطر أول [ضحكة]\nسطر ثانٍ').text, 'سطر أول [laughs]\nسطر ثانٍ');
});
