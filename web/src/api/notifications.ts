import { api } from './client';

export interface AppNotification {
  id: string;
  type: string; // 'budget' | 'price' | 'weekly' | ...
  text: string;
  data?: Record<string, unknown> | null;
  read?: boolean;
  createdAt: string;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
  unreadCount: number;
}

export function getNotifications() {
  return api<NotificationsResponse>('/notifications');
}

export function markNotificationRead(id: string, read = true) {
  return api<{ ok: boolean; read: boolean }>(
    `/notifications/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: { read } },
  );
}

export function markAllNotificationsRead() {
  return api<{ ok: boolean; count: number }>('/notifications/read-all', {
    method: 'POST',
  });
}

/** Force-send the weekly summary now (Slack + in-app). */
export function triggerDigest() {
  return api<{ sent: number }>('/alerts/digest', { method: 'POST' });
}
