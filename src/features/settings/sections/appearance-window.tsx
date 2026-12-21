import {
  frostAvailable,
  setGlass,
  setGlassChat,
  setGlassChatFrost,
  setGlassFrost,
  useAppearance,
} from "../../../lib/appearance";
import { GLASS_CHAT_FROST, GLASS_FROST } from "../../../lib/themes";
import { Switch } from "../../../ui/SettingsCard";
import { ChatWidthPreview, ChatWidthSlider } from "../ChatWidthSlider";
import { GlassFrostSlider } from "../GlassFrostSlider";
import type { SettingEntry } from "../settings-search";

/** Appearance's Window section: its glass and the chat's width. */
export function useWindowEntries(): SettingEntry[] {
  const appearance = useAppearance();
  return [
    ...(frostAvailable
      ? [
          {
            id: "glass",
            category: "appearance" as const,
            section: "Window",
            title: "Frosted glass",
            description:
              "The sidebar and header let the desktop behind the window show through, blurred.",
            keywords:
              "frost frosted glass blur translucent transparent vibrancy sidebar header window opacity",
            block: true,
            accessory: () => (
              <Switch
                label="Frosted sidebar and header"
                checked={appearance.value.glass}
                onChange={setGlass}
              />
            ),
            render: () =>
              appearance.value.glass && (
                <GlassFrostSlider
                  label="Frost in the sidebar and header"
                  value={appearance.value.glassFrost}
                  range={GLASS_FROST}
                  onChange={setGlassFrost}
                />
              ),
          },
          {
            id: "glass-chat",
            category: "appearance" as const,
            section: "Window",
            title: "Frosted chat",
            description:
              "The chat lets some of the frost through too. Over a bright or busy desktop it can get harder to read.",
            keywords:
              "frost frosted glass blur translucent transparent vibrancy chat conversation thread background opacity",
            block: true,
            accessory: () => (
              <Switch
                label="Frosted chat"
                checked={appearance.value.glass && appearance.value.glassChat}
                disabled={!appearance.value.glass}
                onChange={setGlassChat}
              />
            ),
            render: () =>
              appearance.value.glass &&
              appearance.value.glassChat && (
                <GlassFrostSlider
                  label="Frost in the chat"
                  value={appearance.value.glassChatFrost}
                  range={GLASS_CHAT_FROST}
                  onChange={setGlassChatFrost}
                />
              ),
          },
        ]
      : []),
    {
      id: "chat-width",
      category: "appearance",
      section: "Window",
      title: "Chat width",
      description:
        "How wide the conversation grows in a wide window. Messages, the composer and the new-thread page follow it.",
      keywords:
        "chat thread conversation column reading width wide narrow monitor screen layout composer messages",
      block: true,
      accessory: () => <ChatWidthSlider />,
      render: () => <ChatWidthPreview />,
    },
  ];
}
