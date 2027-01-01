import { useSession } from "@/lib/auth/session";
import { RADIUS, useColors } from "@/lib/theme";
import { type ComponentRef, useRef, useState } from "react";
import { KeyboardAvoidingView, StyleSheet, Text, TextInput, View } from "react-native";
import { Button } from "./button";

export function SignInForm({
  initialEmail = "",
  onSignedIn,
}: {
  initialEmail?: string;
  onSignedIn?: () => void;
}) {
  const colors = useColors();
  const { signIn } = useSession();
  // Not state fed back through `value`: that can overwrite keys typed, or
  // filled by a password manager, while a render is under way.
  const typed = useRef({ email: initialEmail, password: "" });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);

  async function submit() {
    const { email, password } = typed.current;
    if (submitting || !email.trim() || !password) return;
    setSubmitting(true);
    const problem = await signIn(email.trim(), password).catch(
      () => "Something went wrong. Try again in a moment.",
    );
    setSubmitting(false);
    setError(problem);
    if (!problem) onSignedIn?.();
  }

  const input = [
    styles.input,
    { backgroundColor: colors.surface, color: colors.foreground, borderColor: colors.separator },
  ];

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>
        Jim
      </Text>
      <View style={styles.form}>
        <TextInput
          accessibilityLabel="Email"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          keyboardType="email-address"
          defaultValue={initialEmail}
          onChangeText={(text) => {
            typed.current.email = text;
          }}
          onSubmitEditing={() => passwordInput.current?.focus()}
          placeholder="Email"
          placeholderTextColor={colors.muted}
          returnKeyType="next"
          style={input}
          submitBehavior="submit"
          textContentType="username"
        />
        <TextInput
          ref={passwordInput}
          accessibilityLabel="Password"
          autoComplete="current-password"
          onChangeText={(text) => {
            typed.current.password = text;
          }}
          onSubmitEditing={submit}
          placeholder="Password"
          placeholderTextColor={colors.muted}
          returnKeyType="go"
          secureTextEntry
          style={input}
          textContentType="password"
        />
        {error && (
          <Text accessibilityRole="alert" selectable style={{ color: colors.danger, fontSize: 15 }}>
            {error}
          </Text>
        )}
        <Button label="Sign in" busy={submitting} onPress={submit} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", paddingHorizontal: 24, gap: 24 },
  title: { fontSize: 34, fontWeight: "700", textAlign: "center" },
  form: { gap: 12 },
  input: {
    minHeight: 50,
    borderRadius: RADIUS.control,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    fontSize: 17,
  },
});
