import { useEffect, useRef } from "react";
import { getToken } from "../api/client";

export function useWebSocket(enabled, rooms, onMessage, onReconnect, { syncOnOpen = false } = {}) {
  const handlers = useRef({ onMessage, onReconnect });
  useEffect(() => { handlers.current = { onMessage, onReconnect }; }, [onMessage, onReconnect]);
  const roomsKey = JSON.stringify(rooms || []);

  useEffect(() => {
    if (!enabled) return;
    let socket;
    let retryTimer;
    let disposed = false;
    let retrying = false;

    function connect() {
      const token = getToken();
      if (!token || disposed) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      socket.onopen = () => {
        if (disposed) return;
        for (const room of JSON.parse(roomsKey)) socket.send(JSON.stringify({ action: "subscribe", room }));
        if (retrying || syncOnOpen) handlers.current.onReconnect?.();
      };
      socket.onmessage = (event) => {
        if (disposed) return;
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        handlers.current.onMessage?.(data);
      };
      socket.onclose = (event) => {
        if (disposed || event.code === 1008) return;
        retrying = true;
        retryTimer = setTimeout(connect, 3000);
      };
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      if (socket) {
        socket.onclose = null;
        socket.onmessage = null;
        if (socket.readyState === WebSocket.CONNECTING) socket.onopen = () => socket.close();
        else socket.close();
      }
    };
  }, [enabled, roomsKey, syncOnOpen]);
}
