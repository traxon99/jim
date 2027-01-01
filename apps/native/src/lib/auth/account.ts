import type { SqliteStore } from "../db/sqlite-store";

/**
 * Whose data this phone holds. It lives beside that data, apart from the
 * Supabase session: an expired session must never lock a lifter with no signal
 * out of their own workouts.
 */
export interface Account {
  id: string;
  email: string;
}

const ACCOUNT_KEY = "account";
export const ACCOUNT_TOPIC = `kv:${ACCOUNT_KEY}` as const;

export const readAccount = (store: SqliteStore) => store.readValue<Account>(ACCOUNT_KEY);
export const writeAccount = (store: SqliteStore, account: Account) =>
  store.writeValue(ACCOUNT_KEY, account);
