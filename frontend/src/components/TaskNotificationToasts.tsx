import React, { useEffect } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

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
          <CheckCircle2 size={16} style={{ color: '#22c55e', flexShrink: 0 }} />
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
