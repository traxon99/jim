/** Text typed into a field that saves when it's left. */
export interface OpenField {
  type(text: string): void;
  /** Saves what was typed since the last save, and waits for any save under way. */
  save(): Promise<void>;
}

export function createOpenField(save: (text: string) => Promise<unknown>): OpenField {
  let typed: string | null = null;
  let saving: Promise<unknown> | null = null;
  return {
    type(text) {
      typed = text;
    },
    async save() {
      if (typed !== null) {
        const text = typed;
        typed = null;
        saving = save(text);
      }
      // One already under way counts too: the workout must not end before it.
      const current = saving;
      try {
        await current;
      } finally {
        if (saving === current) saving = null;
      }
    },
  };
}

const fields = new Set<OpenField>();

export function registerOpenField(field: OpenField): () => void {
  fields.add(field);
  return () => {
    fields.delete(field);
  };
}

/**
 * Saves whatever is still being typed. A header button or leaving the app
 * doesn't take focus from a field, so it would never hear it was left.
 */
export async function saveOpenFields(): Promise<void> {
  await Promise.all([...fields].map((field) => field.save()));
}
