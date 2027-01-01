import { getRandomValues, randomUUID } from "expo-crypto";

// Hermes has no Web Crypto; @jim/core's uuidv7 needs the random part of it.
if (typeof globalThis.crypto?.getRandomValues !== "function") {
  Object.defineProperty(globalThis, "crypto", {
    value: { getRandomValues, randomUUID },
    configurable: true,
  });
}
