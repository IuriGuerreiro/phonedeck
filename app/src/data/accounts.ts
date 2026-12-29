// Real accounts: the accounts table, filled in by jobs run on the phones.
import { api, type Account, type PlatformId } from "@/api";
import type { WarmupOptions } from "@/settings/warmup/store";

export type { Account };

export const accountsApi = {
  list: () => api.listAccounts(),
  remove: api.deleteAccount,

  /** Reads the accounts logged in to `platform` on a phone and saves them. Returns the usernames found. */
  async sync(serial: string, platform: PlatformId): Promise<string[]> {
    const r = (await api.runJob(serial, { action: "list_accounts", platform })) as { accounts?: string[] };
    return r?.accounts ?? [];
  },

  switchTo: (a: Account) =>
    api.runJob(a.serial, { action: "switch_account", platform: a.platform, username: a.username }),

  warmUp: async (a: Account, opts: WarmupOptions) =>
    (
      (await api.runJob(a.serial, { action: "warmup", platform: a.platform, username: a.username, ...opts })) as {
        stopped?: boolean;
      }
    )?.stopped,

  stop: api.stopJob,
};
