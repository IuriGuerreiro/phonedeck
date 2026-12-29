import type { Account, PostVisibility } from "../../api.ts";
import { accountName, platformInfo } from "../../data/platforms.ts";

export function destinationsFor(
  accounts: Account[],
  phoneName: (serial: string) => string,
  preference: PostVisibility,
) {
  return accounts.flatMap((account) => {
    const platform = platformInfo(account.platform);
    if (!platform?.visibilities.length) return [];
    const choices = platform.visibilities;
    const visibility = choices.includes(preference) ? preference : choices[0];
    return [
      {
        key: String(account.id),
        serial: account.serial,
        label: [accountName(account), platform.label, phoneName(account.serial)].join(" · "),
        account,
        platform: platform.label,
        adjustable: choices.length > 1,
        visibility,
      },
    ];
  });
}
