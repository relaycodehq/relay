import { useMemo, useState } from "react";
import { useAppearance } from "../../../lib/appearance";
import {
  resolveChoice,
  themesFor,
  type ResolvedAppearance,
  type ThemeKind,
} from "../../../lib/themes";
import { relayIconSvg, svgDataUrl } from "../../../lib/relay-icon";
import type { SettingEntry } from "../settings-search";
import { useSidebarEntries } from "./appearance-sidebar";
import { useSeasonalEntry } from "./appearance-seasonal";
import { useWindowEntries } from "./appearance-window";
import { ThemeImportSettings } from "../ThemeImportSettings";
import {
  TypographyAdvancedSwitch,
  TypographySettings,
} from "../TypographySettings";
import { kindLabels, ThemeChoiceCard, ThemeModes } from "../ThemeCards";

export function useAppearanceEntries(): SettingEntry[] {
  const appearance = useAppearance();
  const sidebar = useSidebarEntries();
  const windowEntries = useWindowEntries();
  const seasonal = useSeasonalEntry();
  const iconSrc = useMemo(
    () => svgDataUrl(relayIconSvg(appearance.accent)),
    [appearance.accent],
  );
  const { mode } = appearance.value;
  const looks: Record<ThemeKind, ResolvedAppearance> = {
    light: resolveChoice("light", appearance.value.light),
    dark: resolveChoice("dark", appearance.value.dark),
  };
  // Following the system shows both themes; the preview follows the one
  // being edited.
  const kinds: ThemeKind[] = mode === "system" ? ["light", "dark"] : [mode];
  const [editing, setEditing] = useState<ThemeKind>();
  const previewKind =
    editing && kinds.includes(editing) ? editing : appearance.palette.kind;

  return [
    {
      id: "theme",
      category: "appearance",
      section: "Colours",
      title: "Theme",
      description:
        "Follow the system or keep Relay light or dark. Each mode has its own theme.",
      keywords:
        "appearance color colour mode light dark system night code preview syntax diff",
      block: true,
      render: () => (
        <ThemeModes mode={mode} looks={looks} preview={previewKind} />
      ),
    },
    ...kinds.map((kind) => ({
      id: `${kind}-theme`,
      category: "appearance" as const,
      section: "Colours",
      title: `${kindLabels[kind]} theme`,
      description:
        mode === "system"
          ? `Used while your system is in ${kind} mode.`
          : undefined,
      keywords:
        themesFor(kind)
          .map((t) => t.name)
          .join(" ") +
        " accent background foreground contrast color colour palette skin",
      block: true,
      render: () => (
        <div onFocusCapture={() => setEditing(kind)}>
          <ThemeChoiceCard
            kind={kind}
            choice={appearance.value[kind]}
            look={looks[kind]}
          />
        </div>
      ),
    })),
    {
      id: "vscode-themes",
      category: "appearance",
      section: "Colours",
      title: "VS Code themes",
      description:
        "Install any colour theme from Open VSX. Its themes join the light and dark lists above, code colours included.",
      keywords:
        "vscode vs code open vsx import install extension marketplace cursor noir",
      block: true,
      render: () => <ThemeImportSettings />,
    },
    {
      id: "icon",
      category: "appearance",
      section: "Colours",
      title: "App icon",
      description:
        "The dock icon and the Relay mark follow your accent color automatically.",
      keywords: "dock logo mark brand",
      render: () => (
        <img
          className="settings-app-icon"
          src={iconSrc}
          width={64}
          height={64}
          alt="Relay app icon preview"
        />
      ),
    },
    ...windowEntries,
    ...sidebar,
    seasonal,
    {
      id: "typography",
      category: "appearance",
      section: "Text",
      title: "Typography",
      keywords:
        "font family typeface size text code monospace terminal interface prompt zoom smoothing wrap",
      block: true,
      accessory: () => <TypographyAdvancedSwitch />,
      render: () => <TypographySettings />,
    },
  ];
}
