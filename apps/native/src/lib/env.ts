// Expo inlines EXPO_PUBLIC_* only where it's written out in full.
const values = {
  EXPO_PUBLIC_JIM_URL: process.env.EXPO_PUBLIC_JIM_URL,
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
};

function required(name: keyof typeof values): string {
  const value = values[name];
  if (!value) throw new Error(`${name} is required (see apps/native/.env.example)`);
  return value;
}

export const env = {
  jimUrl: required("EXPO_PUBLIC_JIM_URL").replace(/\/+$/, ""),
  supabaseUrl: required("EXPO_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: required("EXPO_PUBLIC_SUPABASE_ANON_KEY"),
};
