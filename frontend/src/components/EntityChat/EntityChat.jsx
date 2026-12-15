import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { useApiResource } from "../../hooks/useApiResource";
import { EmployeeLink } from "../../pages/Profile/EmployeeCard";
import { useSubmit } from "../../hooks/useSubmit";
import { useWebSocket } from "../../hooks/useWebSocket";
import { formatDateTime, httpLink } from "../../utils/format";
import RequestState from "../RequestState/RequestState";

function ChatBody({ body }) {
  return body.split(/(https?:\/\/[^\s<>"']+)/gi).map((part, index) => {
    const url = httpLink(part);
    return url ? <a key={index} className="link-btn" href={url} target="_blank" rel="noreferrer">{part}</a> : part;
  });
}

function containsMention(body, label) {
  let offset = body.indexOf(label);
  while (offset !== -1) {
    const before = body[offset - 1];
    const after = body[offset + label.length];
    if ((!before || /\s/.test(before)) && (!after || /[\s,.!?;:)}\]]/.test(after))) return true;
    offset = body.indexOf(label, offset + label.length);
  }
  return false;
}

const INPUT_LABELS = { deal: "Сообщение в чат сделки", task: "Сообщение в чат задачи", room: "Сообщение в чат" };

export default function EntityChat({ entityType, entityId, currentUserId, memberIds, onSeen }) {
  const [input, setInput] = useState("");
  const [recent, setRecent] = useState({});
  const [earlier, setEarlier] = useState(null);
  const [selection, setSelection] = useState([]);
  const [suggest, setSuggest] = useState(false);
  const inputRef = useRef(null);
  const messagesRef = useRef(null);
  const nearEnd = useRef(true);
  const scrollAnchor = useRef(null);
  const endpoint = `/api/chats/${entityType}/${encodeURIComponent(entityId)}/messages`;
  const messagesRequest = useApiResource(endpoint);
  const users = useApiResource(suggest ? "/api/users" : null);
  const { pending, error, submit } = useSubmit();
  const history = useSubmit();
  const conversations = new Map(
    [...(earlier?.items || []), ...(messagesRequest.data?.items || []), ...Object.values(recent)]
      .map((message) => [message.message_id, message]),
  );
  const messages = [...conversations.values()].sort((first, second) => (
    Date.parse(first.created_at) - Date.parse(second.created_at)
    || first.created_at.localeCompare(second.created_at) || first.message_id.localeCompare(second.message_id)
  ));
  const latestId = messages.at(-1)?.message_id;
  const oldestId = earlier?.items.at(0)?.message_id || messagesRequest.data?.items.at(0)?.message_id;
  const hasMore = earlier?.hasMore ?? messagesRequest.data?.has_more;
  const inputLabel = INPUT_LABELS[entityType];
  const query = suggest ? input.match(/(?:^|\s)@([^@\n]{0,60})$/)?.[1] : undefined;
  const matches = query === undefined ? [] : (users.data?.items || []).filter((user) => (
    user.is_active !== false && user.user_id !== currentUserId && (!memberIds || memberIds.includes(user.user_id))
    && user.full_name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"))
  )).slice(0, 7);
  const addMessage = (message) => {
    if (message?.message_id) setRecent((old) => ({ ...old, [message.message_id]: message }));
  };

  useWebSocket(true, [`${entityType}:${entityId}`], (event) => {
    if (event.entity_type !== entityType || event.entity_id !== entityId) return;
    if (event.type === "chat_message") addMessage(event.message);
    if (event.type === "chat_updated") messagesRequest.reload();
  }, messagesRequest.reload, { syncOnOpen: entityType === "room" });

  useLayoutEffect(() => {
    const list = messagesRef.current;
    const anchor = scrollAnchor.current;
    if (anchor) {
      list.scrollTop = anchor.top + list.scrollHeight - anchor.height;
      scrollAnchor.current = null;
    } else if (nearEnd.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [latestId, earlier]);

  useEffect(() => {
    if (!onSeen || !latestId) return;
    const readVisible = () => {
      if (document.visibilityState === "visible") onSeen(latestId);
    };
    readVisible();
    document.addEventListener("visibilitychange", readVisible);
    return () => document.removeEventListener("visibilitychange", readVisible);
  }, [latestId, onSeen]);

  useEffect(() => {
    // Подтягиваем сохранённые сообщения, даже если сервер не доставил событие.
    const syncVisible = () => {
      if (document.visibilityState === "visible") messagesRequest.reload();
    };
    const timer = setInterval(syncVisible, 7000);
    document.addEventListener("visibilitychange", syncVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", syncVisible);
    };
  }, [messagesRequest.reload]);

  function loadEarlier() {
    history.submit(async () => {
      const loaded = await api(`${endpoint}?before=${encodeURIComponent(oldestId)}`);
      const list = messagesRef.current;
      if (!list) return;
      scrollAnchor.current = { top: list.scrollTop, height: list.scrollHeight };
      setEarlier((previous) => ({ items: [...loaded.items, ...(previous?.items || [])], hasMore: loaded.has_more }));
    });
  }

  function selectMention(user) {
    const label = `@${user.full_name}`;
    setInput((current) => `${current.slice(0, current.length - query.length - 1)}${label} `);
    setSelection((current) => [...current.filter((item) => item.id !== user.user_id && item.label !== label), { id: user.user_id, label }]);
    setSuggest(false);
    inputRef.current.focus();
  }

  return (
    <div className="form-stack entity-chat">
      <div className="chat-messages" aria-live="polite" ref={messagesRef} onScroll={(event) => {
        const list = event.currentTarget;
        nearEnd.current = list.scrollHeight - list.clientHeight - list.scrollTop < 48;
      }}>
        {hasMore && <button type="button" className="btn btn-sm chat-earlier" disabled={history.pending} onClick={loadEarlier}>
          {history.pending ? "Загрузка…" : "Более ранние сообщения"}
        </button>}
        {history.error && <p className="notice notice-error" role="alert">{history.error}</p>}
        {(messages.length === 0 || messagesRequest.error) && <RequestState request={messagesRequest} empty={!messages.length ? "Сообщений пока нет" : ""} />}
        {messages.map((message) => (
          <div key={message.message_id} className={`panel chat-message ${message.author_id === currentUserId ? "chat-message-own" : ""}`}>
            <div>
              <strong><EmployeeLink user={{ user_id: message.author_id, full_name: message.author_name }} variant="name" /></strong>{" "}
              <span className="muted">{formatDateTime(message.created_at)}</span>
            </div>
            <p><ChatBody body={message.body} /></p>
          </div>
        ))}
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        const body = input.trim();
        if (!body) return;
        submit(async () => {
          const mention_user_ids = selection.filter((person) => containsMention(body, person.label)).map((person) => person.id);
          const message = await api(endpoint, { method: "POST", body: { body, mention_user_ids } });
          nearEnd.current = true;
          addMessage(message);
          setSelection([]);
          setInput("");
          setSuggest(false);
          messagesRequest.reload();
        });
      }}>
        <div className="inline-form">
          <input ref={inputRef} className="input" aria-label={inputLabel} placeholder={`${inputLabel}…`} maxLength={4000}
            value={input} disabled={pending} onChange={(event) => {
              const next = event.target.value;
              setInput(next);
              setSuggest(/(?:^|\s)@[^@\n]{0,60}$/.test(next));
            }} />
          <button className="btn btn-primary" disabled={pending || !input.trim()}>Отправить</button>
        </div>
        {query !== undefined && (
          <div className="mention-options" aria-label="Сотрудники для упоминания">
            <RequestState request={users} empty={!matches.length ? "Сотрудники не найдены" : ""} />
            {matches.map((user) => (
              <button type="button" key={user.user_id} className="btn btn-sm" onClick={() => selectMention(user)}>
                {user.full_name}
              </button>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
