// Common English irregular verbs (our own list), for the English of Hebrew verb forms.

// "base past" pairs. The past of "be" is "was"; "were" is chosen by the caller from the pronoun.
const PAIRS = `
arise arose, awake awoke, be was, bear bore, beat beat, become became, begin began, behold beheld, bend bent, bet bet,
bid bid, bind bound, bite bit, bleed bled, blow blew, break broke, breed bred, bring brought, broadcast broadcast, build built,
burn burnt, burst burst, buy bought, cast cast, catch caught, choose chose, cling clung, come came, cost cost, creep crept,
cut cut, deal dealt, dig dug, do did, draw drew, dream dreamt, drink drank, drive drove, dwell dwelt, eat ate,
fall fell, feed fed, feel felt, fight fought, find found, fit fit, flee fled, fling flung, fly flew, forbid forbade,
forecast forecast, foresee foresaw, foretell foretold, forget forgot, forgive forgave, forsake forsook, freeze froze, get got, give gave, go went,
grind ground, grow grew, hang hung, have had, hear heard, hide hid, hit hit, hold held, hurt hurt, keep kept,
kneel knelt, knit knit, know knew, lay laid, lead led, leap leapt, learn learned, leave left, lend lent, let let,
lie lay, light lit, lose lost, make made, mean meant, meet met, mislead misled, mistake mistook, misunderstand misunderstood, mow mowed,
overcome overcame, overhear overheard, oversee oversaw, oversleep overslept, overtake overtook, overthrow overthrew, partake partook, pay paid, prove proved, put put,
quit quit, read read, rebuild rebuilt, redo redid, repay repaid, rewrite rewrote, rid rid, ride rode, ring rang, rise rose,
run ran, saw sawed, say said, see saw, seek sought, sell sold, send sent, set set, sew sewed, shake shook,
shed shed, shine shone, shoot shot, show showed, shrink shrank, shut shut, sing sang, sink sank, sit sat, slay slew,
sleep slept, slide slid, sling slung, slink slunk, slit slit, smite smote, sow sowed, speak spoke, speed sped, spend spent,
spill spilt, spin spun, spit spat, split split, spread spread, spring sprang, stand stood, steal stole, stick stuck, sting stung,
stink stank, stride strode, strike struck, string strung, strive strove, swear swore, sweep swept, swell swelled, swim swam, swing swung,
take took, teach taught, tear tore, tell told, think thought, throw threw, thrust thrust, tread trod, undergo underwent, understand understood,
undertake undertook, undo undid, unwind unwound, uphold upheld, upset upset, wake woke, wear wore, weave wove, wed wed, weep wept,
wet wet, win won, wind wound, withdraw withdrew, withhold withheld, withstand withstood, wring wrung, write wrote
`;

/** Irregular verbs by base form. */
export const IRREGULAR_VERBS: Readonly<Record<string, { past: string }>> = Object.fromEntries(
  PAIRS.split(',').map((pair) => {
    const [base = '', past = ''] = pair.trim().split(' ');
    return [base, { past }];
  }),
);

/** Irregular third-person singular present forms by base form. */
export const IRREGULAR_THIRD_PERSON: Readonly<Record<string, string>> = { be: 'is', have: 'has', do: 'does', go: 'goes' };
