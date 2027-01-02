import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { TaskNotificationVariant } from '../types';

const VARIANT_ICONS = {
  success: { Icon: CheckCircle2, color: '#22c55e' },
  error: { Icon: AlertCircle, color: '#ef4444' },
  info: { Icon: Info, color: '#60a5fa' },
} as const;

const VariantIcon: React.FC<{ variant?: TaskNotificationVariant }> = ({
  variant = 'success',
}) => {
  const { Icon, color } = VARIANT_ICONS[variant];
  return <Icon size={16} style={{ color, flexShrink: 0 }} />;
};

export const TaskNotificationToasts: React.FC = () => {
  const { taskNotifications, dismissTaskNotification, setActiveTab } = useAppStore();

  useEffect(() => {
    if (taskNotifications.length === 0) return;
    const timers = taskNotifications.map((n) =>
      window.setTimeout(() => dismissTaskNotification(n.id), 6000)
    );
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [taskNotifications, dismissTaskNotification]);

  if (taskNotifications.length === 0) return null;

  return (
    <div className="task-toast-stack" role="status" aria-live="polite">
      {taskNotifications.map((item) => (
        <div
          key={item.id}
          className="task-toast-card"
          onClick={() => {
            setActiveTab(item.tabId);
            dismissTaskNotification(item.id);
          }}
        >
          <VariantIcon variant={item.variant} />
          <div className="task-toast-body">
            <div className="task-toast-title">{item.title}</div>
            <div className="task-toast-msg">{item.message}</div>
          </div>
          <button
            type="button"
            className="icon-btn"
            style={{ padding: 2 }}
            onClick={(e) => {
              e.stopPropagation();
              dismissTaskNotification(item.id);
            }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
};
