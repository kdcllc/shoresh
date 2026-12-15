---
title: "Turning a Hebrew root into conjugated verbs and nouns"
topic: conjugation-and-noun-patterns
date: 2026-12-15
status: adopted
goals: [root-builder]
supersedes: []
memory: [20261215T133557Z-1200c8e3]
---

# Turning a Hebrew root into conjugated verbs and nouns

## Question

Can Shoresh build verb conjugations and nouns from a root with offline rules, explain each
form, and avoid teaching words that do not exist?

## Load-bearing conclusions

- Rules can conjugate a verb once its binyan and a few facts are known. They cannot tell which
  binyanim a root uses or which nouns exist; that needs a list of real words.
- Facts needed per verb: binyan, shin or sin, pa'al future vowel, present type, infinitive
  override, whether a first נ/י drops, whether a middle ו/י is a consonant, irregular table.
- Five active binyanim (pa'al, nif'al, pi'el, hif'il, hitpa'el) cover about 91% of verb uses
  in one Modern Hebrew corpus.
- The report's strong-verb tables for all seven binyanim match open data and can seed tests.
- Action nouns are mostly regular outside pa'al, but not always. Other noun patterns help a
  learner recognise words and must not be used to invent them.
- Roots stay bare letters; shin/sin belongs to the verb record.

## Per-question findings

Confidence: **high** = documented by an official source · **medium** = several
independent sources agree · **low** = inferred or single community source.

### Q1: Regular conjugation in seven binyanim

Templates and full tables. Every form was found in [2], and those [1] covers agree apart from
three nif'al forms it lacks — confidence: medium

### Q2: Pa'al vowels

A guttural in second or third place usually gives a future in "a". Otherwise the vowel must be
stored (יִכְתּוֹב, יִלְמַד) — confidence: medium

### Q3: Weak root classes

Ordered rules exist for each class. Pa'al examples match open data; other binyanim have few
checked tables. The plural future of נסע is יִסְּעוּ: the report lacks the dagesh, [2] and [6] have it —
confidence: low

### Q4, Q19: Dagesh, shva and spelling

Kubbutz is written as shuruk. Holam takes vav except in futures like תֹּאכַל [3] —
confidence: high

### Q5, Q6: Irregular verbs and root detection

Fixed tables for הלך, נתן, לקח, אמר, היה, יכול and others. Bare letters do not settle every
root class — confidence: medium

### Q7: Which binyanim a root uses

Not predictable: 94% of verb lemmas in one treebank occur in a single binyan [4] —
confidence: medium

### Q8: Datasets

[1] is CC BY-SA 3.0 and comes from Wiktionary. [2] is Apache-2.0, but its tables may derive
from a published book, and its future of ישב is wrong. Hspell (AGPL) and MILA (GPL or unclear)
are unsuitable for bundling — confidence: medium

### Q10: Action nouns

Share of verbs whose listed action noun follows the pattern, measured in [1] with a simple
classifier: pi'el 92%, hif'il 97%, hitpa'el 98%, nif'al 95%, pa'al about 83%. Verbs with no
listed noun are left out, and a regular noun can still differ in meaning — confidence: low

### Q11–Q13: Noun patterns and plurals

Most patterns hint at a meaning without guaranteeing one [5] — confidence: medium

### Q14: Teaching order

Curricula teach present and past before future, and weak classes last. No study of adult
learners was found — confidence: low

## Decisions

- **Adopted:** Pealim is the check for whether a word is real, one word at a time through the
  app's existing lookup. A root search there does not return the whole family (כתב gave 4
  entries, without מִכְתָּב), so each generated word is checked by its own spelling, and "not
  found" never means "not a word".
- **Adopted:** all seven binyanim, every root class in the report and all its noun patterns, with
  checked and unchecked words labelled. The owners proofread the reference forms.
- **Rejected:** shin/sin dots in stored roots, because search, sync and links use bare letters.

## Open questions

- Full checked tables for weak classes outside pa'al. Those forms need the owners' proofreading.

## Sources

1. [UniMorph Hebrew](https://github.com/unimorph/heb) — accessed 2026-12-15
2. [VerbInflector, Eran Tomer](https://github.com/NNLP-IL/Hebrew-Resources/tree/master/code/VerbInflector) — accessed 2026-12-15
3. [Academy of the Hebrew Language: spelling](https://hebrew-academy.org.il/category/%D7%9B%D7%AA%D7%99%D7%91/) — cited by the report
4. [UD Hebrew-IAHLTwiki, HebBinyan statistics](https://universaldependencies.org/treebanks/he_iahltwiki/he_iahltwiki-feat-HebBinyan.html) — cited by the report
5. [Bolozky 2022, Productivity of word formation patterns](https://radical.cnrs.fr/wp-content/uploads/2022/10/Bolozky-2022.pdf) — cited by the report
6. [Pealim](https://www.pealim.com/) — three searches, accessed 2026-12-15
