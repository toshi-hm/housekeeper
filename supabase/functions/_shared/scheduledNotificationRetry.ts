export const isScheduledNotificationHour = (notifyHour: number, currentHour: number): boolean =>
  Number.isInteger(notifyHour) &&
  notifyHour >= 0 &&
  notifyHour <= 23 &&
  currentHour >= notifyHour &&
  currentHour <= Math.min(23, notifyHour + 2);

export type ScheduledNotificationType = "expiry" | "low_stock";

export interface ScheduledAttempt {
  p_user_id: string;
  p_type: ScheduledNotificationType;
  p_date: string;
  p_hour: number;
  p_notify_hour: number;
  p_timezone: string;
}

export const notificationItemKey = (category: string, id: string): string => `${category}:${id}`;

export const filterNotificationItems = <T extends { id: string }>(
  items: readonly T[],
  category: string,
  claimed: ReadonlySet<string>,
): T[] => items.filter((item) => claimed.has(notificationItemKey(category, item.id)));

// The default path defers the network import until cron authentication has passed.
export const createNotificationClient = async (url: string, serviceRoleKey: string) => {
  const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
  return createClient(url, serviceRoleKey);
};

export interface NotificationHandlerDependencies {
  env: (name: string) => string | undefined;
  createClient: typeof createNotificationClient;
  fetch: typeof fetch;
  now: () => Date;
}

export const notificationHandlerDependencies: NotificationHandlerDependencies = {
  env: (name) => Deno.env.get(name),
  createClient: createNotificationClient,
  fetch: (...args) => fetch(...args),
  now: () => new Date(),
};
