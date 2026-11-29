import { FRIDAY_BOOK } from "./fixtures/friday-grocer";
import { CHERWELL_BOOK, RIVERSIDE_BOOK } from "./fixtures/network-stores";
import type { CashBook } from "./types";

/** A business using Cash Crew: its own books, its own planning agents. Stores only share deal terms. */
export interface Store {
  id: string;
  name: string;
  book: CashBook;
}

export const STORES: readonly Store[] = [FRIDAY_BOOK, RIVERSIDE_BOOK, CHERWELL_BOOK].map((book) => ({ id: book.business.id, name: book.business.name, book }));

export function findStore(id: string | null | undefined): Store | undefined {
  return STORES.find((s) => s.id === id);
}

export const agentName = (store: Store) => `${store.name}\u2019s agent`;
