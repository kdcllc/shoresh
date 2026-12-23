import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addWord, db, ensureDefaultLearner } from './db';
import { startKeepStorage } from './keepStorage';

const persist = vi.fn<() => Promise<boolean>>();
const persisted = vi.fn<() => Promise<boolean>>();
let stop: () => void = () => undefined;

function setStorage(value: unknown) {
  Object.defineProperty(navigator, 'storage', { value, configurable: true });
}

async function addOne() {
  const me = await ensureDefaultLearner();
  await addWord(me.id, { hebrew: 'ספר', english: 'book', partOfSpeech: 'noun', tags: [] });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(async () => {
  persist.mockReset().mockResolvedValue(true);
  persisted.mockReset().mockResolvedValue(false);
  setStorage({ persist, persisted });
  await db.delete();
  await db.open();
});

afterEach(() => {
  stop();
  stop = () => undefined;
  Reflect.deleteProperty(navigator, 'storage');
});

describe('startKeepStorage', () => {
  it('does not ask while there are no words, and asks once after the first is saved', async () => {
    stop = startKeepStorage();
    await settle();
    expect(persisted).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    await addOne();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    await addOne();
    await settle();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('asks at the start when there are words already', async () => {
    await addOne();
    stop = startKeepStorage();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
  });

  it('does not ask when the browser already keeps the data', async () => {
    persisted.mockResolvedValue(true);
    await addOne();
    stop = startKeepStorage();
    await vi.waitFor(() => expect(persisted).toHaveBeenCalledTimes(1));
    await settle();
    expect(persist).not.toHaveBeenCalled();
  });

  it('survives a browser without the feature and one that refuses', async () => {
    await addOne();
    setStorage(undefined);
    expect(() => startKeepStorage()()).not.toThrow();
    persist.mockRejectedValue(new Error('blocked'));
    setStorage({ persist, persisted });
    stop = startKeepStorage();
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    await settle();
  });
});
