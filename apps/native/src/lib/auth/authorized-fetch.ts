/** What a request needs to know about who is signed in. */
export interface SessionSource {
  /** The live session, or null when there is none. Throws when that can't be known offline. */
  session(): Promise<{ accessToken: string; userId: string } | null>;
  /** Whose data is on this phone. */
  accountId(): Promise<string | null>;
}

/**
 * `fetch` as the signed-in user. With no session, or one for a different
 * account than the data on this phone, it answers 401 itself: the sync engine
 * reads that as signed out, and one person's workouts are never pushed to
 * another's account. An expired token that can't be refreshed for lack of
 * signal throws, which the engine reads as offline.
 */
export function authorizedFetch(source: SessionSource, fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const [session, accountId] = await Promise.all([source.session(), source.accountId()]);
    if (!session || session.userId !== accountId) return new Response(null, { status: 401 });
    return fetchImpl(input, {
      ...init,
      headers: {
        ...(init?.headers as Record<string, string> | undefined),
        authorization: `Bearer ${session.accessToken}`,
      },
      // The token is the only credential: no cookie rides along.
      credentials: "omit",
    });
  };
}
