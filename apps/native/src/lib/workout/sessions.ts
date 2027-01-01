import type { SessionRow } from "@jim/core";
import { createContext, useContext } from "react";

/** Every workout on this phone, read once for the Lift tab's screens. */
export const SessionsContext = createContext<readonly SessionRow[]>([]);

export const useSessions = () => useContext(SessionsContext);

export const activeSession = (sessions: readonly SessionRow[]) =>
  sessions.find((session) => !session.endedAt && !session.deletedAt);
