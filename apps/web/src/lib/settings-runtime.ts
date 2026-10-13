import { adminPrisma } from "@pratibha/prisma";
import type { Prisma } from "@pratibha/prisma";
import { startSettings } from "@pratibha/shared/settings-runtime";

/** Keep the portal's copy of platform settings fresh, and tell the admin panel what it runs with. */
export function startPlatformSettings() {
  return startSettings({
    app: "web",
    load: () => adminPrisma.platformSetting.findMany({ select: { key: true, value: true } }),
    saveSnapshot: async (key, value) => {
      await adminPrisma.platformSetting.upsert({
        where: { key },
        update: { value: value as Prisma.InputJsonValue },
        create: { key, value: value as Prisma.InputJsonValue },
      });
    },
    logger: { warn: (...args: unknown[]) => console.warn("[settings]", ...args) },
  });
}
