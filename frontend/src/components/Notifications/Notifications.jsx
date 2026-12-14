import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { useApiResource } from "../../hooks/useApiResource";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDateTime } from "../../utils/format";
import Icon from "../Icon/Icon";
import RequestState from "../RequestState/RequestState";

function notificationTarget(payload) {
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      return null;
    }
  }
  return payload?.entity_id && ["deal", "task", "room"].includes(payload.entity_type) ? payload : null;
}

export default function Notifications({ onOpenEntity }) {
  const notifications = useApiResource("/api/notifications");
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState([]);
  const container = useRef(null);
  const trigger = useRef(null);
  const action = useSubmit();
  const items = notifications.data?.items || [];
  const unread = items.filter((item) => !item.is_read && !read.includes(item.notification_id)).length;

  useWebSocket(true, [], (event) => {
    if (event.type === "notification") notifications.reload();
  }, notifications.reload, { syncOnOpen: true });

  useEffect(() => {
    if (!open) return;
    const onOutside = (event) => {
      if (!container.current.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current.focus();
      }
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function openNotification(item) {
    action.submit(async () => {
      if (!item.is_read && !read.includes(item.notification_id)) {
        await api(`/api/notifications/${item.notification_id}/read`, { method: "POST" });
        setRead((current) => [...current, item.notification_id]);
        notifications.reload();
      }
      const target = notificationTarget(item.payload);
      if (target) {
        setOpen(false);
        trigger.current.focus();
        onOpenEntity(target);
      }
    });
  }

  return (
    <div className="notifications" ref={container}>
      <button ref={trigger} className="btn btn-ghost btn-sm" aria-label={unread ? `Уведомления · непрочитанных ${unread}` : "Уведомления"}
        aria-expanded={open} onClick={() => {
          setOpen(!open);
          if (!open) notifications.reload();
        }}>
        <Icon name="bell" size={16} />
        {unread > 0 && <span className="badge badge-accent">{unread}</span>}
      </button>
      {open && (
        <section className="panel notifications-popover" aria-label="Список уведомлений">
          <h3>Уведомления</h3>
          {action.error && <p className="notice notice-error" role="alert">{action.error}</p>}
          {(items.length === 0 || notifications.error) && <RequestState request={notifications} empty={!items.length ? "Уведомлений пока нет" : ""} />}
          <ul>
            {items.map((item) => (
              <li key={item.notification_id}>
                <button className="notification-item" disabled={action.pending} onClick={() => openNotification(item)}>
                  <strong>{item.title}</strong>
                  <span className="muted">{formatDateTime(item.created_at)}</span>
                  {!item.is_read && !read.includes(item.notification_id) && <span className="badge badge-accent">Новое</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
