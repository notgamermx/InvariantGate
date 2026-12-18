import { TruthGraphStore, ensureCoreInvariants } from "@invariantgate/core";

const globalForStore = globalThis as unknown as {
  __invariantGateStore?: TruthGraphStore;
};

export function getStore(): TruthGraphStore {
  if (!globalForStore.__invariantGateStore) {
    const store = new TruthGraphStore();
    ensureCoreInvariants(store);
    globalForStore.__invariantGateStore = store;
  }
  return globalForStore.__invariantGateStore;
}
