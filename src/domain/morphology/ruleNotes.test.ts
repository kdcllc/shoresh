import { describe, expect, it } from 'vitest';
import { RULE_NOTES } from './ruleNotes';

const entries = Object.entries(RULE_NOTES);
const words = (s: string) => s.trim().split(/\s+/).length;

describe('RULE_NOTES', () => {
  it('has a title, a short text and a Hebrew example for every rule', () => {
    expect(entries.length).toBe(39);
    for (const [id, note] of entries) {
      expect(note.title.length, id).toBeGreaterThan(0);
      expect(words(note.title), id).toBeLessThanOrEqual(6);
      expect(words(note.text), id).toBeLessThanOrEqual(30);
      expect(note.example, id).toMatch(/[א-ת]/);
    }
  });

  it('keeps every text to at most two sentences', () => {
    for (const [id, note] of entries) {
      const sentences = note.text.split(/[.!?](?:\s+|$)/).filter((x) => x.trim().length > 0);
      expect(sentences.length, id).toBeLessThanOrEqual(2);
    }
  });

  it('gives the two action-noun rules different examples', () => {
    expect(RULE_NOTES['noun.action'].example).not.toBe(RULE_NOTES['noun.regular_action'].example);
  });

  it('shows no dot in ב, כ or פ in the soft example', () => {
    const example = RULE_NOTES['dagesh.soft'].example;
    expect(example).toMatch(/[בכפ]/);
    expect(example).not.toMatch(/[בכפ][ְ-ֻ]*ּ/);
  });

  it('avoids grammar terms the learner may not know', () => {
    for (const [id, note] of entries) {
      expect(`${note.title} ${note.text}`, id).not.toMatch(/guttural|assimilat|segolate/i);
    }
  });

  it('shows the dot on ב, כ or פ in the closed-syllable example', () => {
    expect(RULE_NOTES['dagesh.after_closed'].example).toMatch(/[בכפ][ְ-ֻ]*ּ/);
  });

  it('says the hollow middle letter disappears', () => {
    const text = RULE_NOTES['hollow.no_middle'].text;
    expect(text).toMatch(/gone|disappear/);
    expect(text).not.toMatch(/silent/);
  });

  it('hedges the action nouns', () => {
    expect(RULE_NOTES['noun.regular_action'].text).toMatch(/usually/);
    expect(RULE_NOTES['noun.regular_action'].text).toMatch(/some do not/);
    expect(RULE_NOTES['noun.action'].text).toMatch(/many verbs use a different noun/);
  });

  it('explains תֹּאכַל in the no-vav note', () => {
    expect(RULE_NOTES['spelling.no_vav'].text).toContain('תֹּאכַל');
  });

  it('says an irregular verb comes from a fixed list, with no claim that it was checked', () => {
    expect(RULE_NOTES['irregular.stored'].text).toBe(
      'This verb does not follow a pattern, so the form comes from a fixed list in Shoresh.',
    );
  });
});
