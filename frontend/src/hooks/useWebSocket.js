import { useEffect, useRef } from "react";
import { getToken } from "../api/client";

export function useWebSocket(enabled, rooms, onMessage) {
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const roomsKey = JSON.stringify(rooms || []);

  useEffect(() => {
    if (!enabled) return undefined;
    const token = getToken();
    if (!token) return undefined;

    let socket;
    let retryTimer;
    let closed = false;

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      socket.onopen = () => {
        const list = JSON.parse(roomsKey);
        list.forEach((room) => {
          socket.send(JSON.stringify({ action: "subscribe", room }));
        });
      };
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          onMessageRef.current?.(data);
        } catch {
          /* игнорируем некорректные пакеты */
        }
      };
      socket.onclose = () => {
        if (!closed) retryTimer = setTimeout(connect, 3000);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      socket?.close();
    };
  }, [enabled, roomsKey]);
}
