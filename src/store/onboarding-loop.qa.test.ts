// Regression for F-vc27-1. QA on master 040404b recorded
// currentOnboardingStep as ["InviteSend", null, "InviteSend"] when checkAuth()
// re-bound the same signed-in user, and a step change made while that bind
// was in flight was reverted. Those sequences must not happen.
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { useOnboardingStore as UseOnboardingStore, bindOnboardingToUser as BindOnboarding } from './onboardingStore';

type OnboardingStore = typeof UseOnboardingStore;
type BindOnboardingToUser = typeof BindOnboarding;

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

function installMemoryLocalStorage(): void {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (mem.has(key) ? mem.get(key)! : null),
    setItem: (key: string, value: string) => {
      mem.set(key, String(value));
    },
    removeItem: (key: string) => {
      mem.delete(key);
    },
    clear: () => {
      mem.clear();
    },
    key: (index: number) => Array.from(mem.keys())[index] ?? null,
    get length() {
      return mem.size;
    },
  };
  const target = globalThis as typeof globalThis & { window?: typeof globalThis; localStorage?: typeof storage };
  target.window = globalThis;
  target.localStorage = storage;
}

let useOnboardingStore: OnboardingStore;
let bindOnboardingToUser: BindOnboardingToUser;

before(async () => {
  installMemoryLocalStorage();
  const mod = await import('./onboardingStore');
  useOnboardingStore = mod.useOnboardingStore;
  bindOnboardingToUser = mod.bindOnboardingToUser;
});

beforeEach(async () => {
  (globalThis as typeof globalThis & { localStorage: { clear: () => void } }).localStorage.clear();
  await bindOnboardingToUser(null);
  useOnboardingStore.getState().resetOnboarding();
});

describe('onboarding step across checkAuth() bind of the SAME signed-in user', () => {
  it('records every value currentOnboardingStep takes', async () => {
    await bindOnboardingToUser('userA');
    await flush();
    useOnboardingStore.getState().setCurrentStep('InviteSend');
    await flush();
    const seen: Array<string | null> = [useOnboardingStore.getState().currentOnboardingStep];
    const unsub = useOnboardingStore.subscribe((state) => {
      seen.push(state.currentOnboardingStep);
    });
    await bindOnboardingToUser('userA');
    await flush();
    unsub();
    assert.equal(seen.includes(null), false);
    assert.equal(seen[seen.length - 1], 'InviteSend');
    assert.equal(useOnboardingStore.getState().currentOnboardingStep, 'InviteSend');
  });

  it('a step change made while a bind is in flight is kept', async () => {
    await bindOnboardingToUser('userA');
    await flush();
    useOnboardingStore.getState().setCurrentStep('InviteSend');
    await flush();

    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const originalGetItem = AsyncStorage.getItem.bind(AsyncStorage);
    let releaseGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let holdReads = true;
    AsyncStorage.getItem = ((key: string) => {
      if (!holdReads) return originalGetItem(key);
      return gate.then(() => originalGetItem(key));
    }) as typeof AsyncStorage.getItem;

    const seen: Array<string | null> = [useOnboardingStore.getState().currentOnboardingStep];
    const unsub = useOnboardingStore.subscribe((state) => {
      seen.push(state.currentOnboardingStep);
    });
    try {
      const inFlight = bindOnboardingToUser('userA');
      await Promise.resolve();
      await Promise.resolve();
      useOnboardingStore.getState().setCurrentStep('TrialWelcome');
      holdReads = false;
      releaseGate();
      await inFlight;
      await flush();
      unsub();
      assert.equal(seen.includes(null), false);
      assert.equal(useOnboardingStore.getState().currentOnboardingStep, 'TrialWelcome');
    } finally {
      holdReads = false;
      releaseGate();
      AsyncStorage.getItem = originalGetItem as typeof AsyncStorage.getItem;
    }
  });
});
