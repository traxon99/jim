import { useEffect, useRef, useState } from "react";
import { createOpenField, registerOpenField } from "./open-fields";

/** TextInput handlers for a field that saves when it's left, however that happens. */
export function useOpenField(save: (text: string) => Promise<unknown>) {
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  const [field] = useState(() => createOpenField((text) => latest.current(text)));
  useEffect(() => registerOpenField(field), [field]);
  return field;
}
