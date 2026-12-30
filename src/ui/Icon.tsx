import { iconSets, type IconName } from "@/components/icons";

export type { IconName };

/** bussin ui's icons, in the one set Tend is drawn with. The name is what the
 *  icon means, not what it looks like. */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const Drawn = iconSets.line.icons[name];
  return <Drawn size={size} />;
}
