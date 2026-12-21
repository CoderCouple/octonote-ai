/**
 * Asks for a name (a new folder, a rename): a small centred card with one
 * text field, Cancel and a confirm button. Plain RN Modal + TextInput, so it
 * works the same on iOS and Android (Alert.prompt is iOS only).
 */
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { usePalette } from "@/lib/theme";

export function NamePrompt({
  visible,
  title,
  initial = "",
  placeholder,
  confirmLabel,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  title: string;
  initial?: string;
  placeholder?: string;
  confirmLabel: string;
  /** Resolves when done; the prompt closes then. Throw to keep it open. */
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const c = usePalette();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) setName(initial);
  }, [visible, initial]);
  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && trimmed.length <= 120 && !busy;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch {
      // The caller already told the person what went wrong.
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.wrap}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close"
        >
          <View style={[StyleSheet.absoluteFill, styles.backdrop]} />
        </Pressable>
        <View
          style={[
            styles.card,
            { backgroundColor: c.card, borderColor: c.separator },
          ]}
        >
          <Text style={[styles.title, { color: c.textStrong }]}>{title}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={placeholder}
            placeholderTextColor={c.textSubtle}
            autoFocus
            maxLength={120}
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
            accessibilityLabel={title}
            style={[
              styles.input,
              {
                color: c.textStrong,
                backgroundColor: c.background,
                borderColor: c.separator,
              },
            ]}
          />
          <View style={styles.buttons}>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: pressed ? c.pressed : c.fill },
              ]}
            >
              <Text style={[styles.buttonText, { color: c.textStrong }]}>
                Cancel
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void submit()}
              disabled={!canSubmit}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.button,
                {
                  backgroundColor: c.tint,
                  opacity: !canSubmit ? 0.4 : pressed ? 0.8 : 1,
                },
              ]}
            >
              {busy ? (
                <ActivityIndicator color={c.onTint} />
              ) : (
                <Text style={[styles.buttonText, { color: c.onTint }]}>
                  {confirmLabel}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: "center", padding: 24 },
  backdrop: { backgroundColor: "rgba(0,0,0,0.35)" },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 14,
  },
  title: { fontSize: 17, fontWeight: "600" },
  input: {
    fontSize: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  buttons: { flexDirection: "row", gap: 10 },
  button: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontSize: 16, fontWeight: "600" },
});
