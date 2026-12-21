import { Switch } from "../../../ui/SettingsCard";
import { setDecorationsOn, useDecorationsOn } from "../../seasonal/decorations";
import type { SettingEntry } from "../settings-search";

/** The composer's seasonal decorations, which its × turns off too. */
export function useSeasonalEntry(): SettingEntry {
  const isOn = useDecorationsOn();
  return {
    id: "seasonal-decorations",
    category: "appearance",
    section: "Seasonal",
    title: "Seasonal decorations",
    description:
      "The message box dresses up: snow in December, a lit fuse on New Year's Eve, frost in January. The × in the message box turns them off too.",
    keywords:
      "season seasonal festive holiday decorations snow frost ice winter christmas december january new year fireworks fuse composer",
    render: () => (
      <Switch
        label="Seasonal decorations"
        checked={isOn}
        onChange={setDecorationsOn}
      />
    ),
  };
}
